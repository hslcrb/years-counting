import { createServerClock } from './midnight-sync.js'
import { setupRing } from './countdown-ring.js'
import './countdown-ring.css'
import { mountPanel } from '../mesh/panel.js'
import { setupLive } from './live.js'
import { setupControls } from './controls.js'
import { setupSky } from './sky.js'
import gsap from 'gsap'
import { createBoard } from './cards.js'
import { getState } from './clock.js'
import './style.css'
import './live.css'
import { setupLooks } from './look-editor.js'

const find = selector => document.querySelector(selector)
const reduce = matchMedia('(prefers-reduced-motion: reduce)')
const setSky = setupSky(reduce)
const audio = setupControls()
const board = find('#board')
const drawTime = createBoard(board)
const preview = find('#preview')
const final = find('#final')
const last = find('#last')
const drawRing = setupRing()
const fraction = find('#millis')
const milliseconds = new Intl.NumberFormat('ko-KR')
const greeting = find('#greeting')
const yearArt = find('#year')
const announce = find('#announcement')
let previewStart = null
let phase, year, simulating, musicPreview, lastSecond
let transition
const clock = createServerClock()
// Keep the countdown independent of the optional player and its UI dependencies.
let music
import('./playlist.js').then(({ setupPlaylist }) => {
  music = setupPlaylist(clock, start => { previewStart = start; render() })
}).catch(() => { console.warn('플레이리스트를 불러오지 못했습니다.') })

function setYear(value) {
  year = value
  document.body.dataset.year = year
  document.dispatchEvent(new Event('countdown-year'))
  document.title = find('#title').textContent = `${year} 새해 카운트다운`
  const digits = [...String(year)].map(digit => {
    const image = new Image()
    image.alt = digit
    image.src = `/year/${digit}.webp`
    return image
  })
  yearArt.replaceChildren(...digits)
  const when = find('time')
  when.dateTime = `${year}-01-01T00:00:00+09:00`
  when.textContent = `${year}. 01. 01. 00:00:00`
}

function changeScene(state) {
  const entering = !phase
  phase = state.phase
  setSky(phase)
  if (phase === 'celebrate') audio.celebrate()
  simulating = state.preview
  musicPreview = simulating && !!music?.rehearsing
  lastSecond = undefined
  if (!simulating) previewStart = null
  document.body.dataset.phase = phase
  board.hidden = phase !== 'countdown'
  final.hidden = phase !== 'final'
  greeting.hidden = phase !== 'celebrate'
  preview.hidden = !simulating && board.hidden
  preview.classList.toggle('playing', simulating)
  preview.querySelector('span').textContent = musicPreview ? '미리듣기 종료'
    : simulating ? '미리보기 종료' : '마지막 10초 미리보기'
  announce.textContent = (simulating ? '미리보기. ' : '') +
    (phase === 'celebrate' ? greeting.textContent : phase === 'final' ? '마지막 10초' : '실시간 카운트다운')

  transition?.progress(1).kill()
  if (reduce.matches) return
  const reveal = { opacity: 0, y: 18, duration: .42, ease: 'power3.out', clearProps: 'transform,opacity' }
  transition = gsap.timeline()
  if (phase !== 'final') {
    const custom = find('#personal-title:not([hidden]), #personal-logo:not([hidden])')
    transition.from(custom || '#year img', { ...reveal, scale: .68, stagger: .045, ease: 'back.out(1.6)' }, 0)
  }
  if (phase === 'countdown') {
    transition.from('.column', { ...reveal, rotationX: -70, y: 45, stagger: .045 }, entering ? .1 : 0)
  } else if (phase === 'celebrate') {
    transition.from(greeting, { ...reveal, scale: .9 }, .2)
  }
  if (!preview.hidden) transition.from(preview, reveal, .22)
}

function render() {
  const now = Math.floor(clock.now())
  // Server clock corrections must not change elapsed rehearsal time.
  const elapsed = previewStart === null ? null : Date.now() - previewStart
  const state = getState(now, elapsed === null ? null : now - elapsed, music?.rehearsing)
  if (year !== state.year) setYear(state.year)
  if (phase !== state.phase || simulating !== state.preview ||
      musicPreview !== (state.preview && !!music?.rehearsing)) changeScene(state)
  music?.tick(now, state)
  const { remaining } = state
  if (phase === 'countdown') {
    const seconds = Math.floor(remaining / 1000)
    if (lastSecond !== undefined && lastSecond !== seconds) audio.tick(false)
    lastSecond = seconds
    drawTime(remaining, !reduce.matches)
  } else if (phase === 'final') {
    drawRing(remaining)
    fraction.textContent = milliseconds.format(remaining)
    const second = Math.ceil(remaining / 1000)
    if (second === lastSecond) return
    lastSecond = second
    audio.tick(true)
    last.textContent = second
    if (!reduce.matches) {
      gsap.fromTo(last, { yPercent: -10, scale: 1.075, rotationX: 20, opacity: .7 },
        { yPercent: 0, scale: 1, rotationX: 0, opacity: 1, duration: .27, ease: 'expo.out', overwrite: true })
    }
  }
}

preview.addEventListener('click', () => {
  previewStart = simulating ? null : Date.now()
  render()
})
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && simulating && !find('#stage').hasAttribute('data-selecting') &&
      !document.querySelector('dialog[open]') && !document.body.classList.contains('designing')) {
    e.stopImmediatePropagation()
    previewStart = null
    render()
  }
})
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) render()
})
render()
gsap.ticker.add(render)
setupLive()
setupLooks()

mountPanel('countdown')
