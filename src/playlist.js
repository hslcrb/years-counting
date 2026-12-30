import { newYearTargetMs, planSync } from './midnight-sync.js'
import { mountPlaylist } from './playlist-view.jsx'
import { positionPlaylist } from './playlist-position.js'
import './playlist.css'

const kst = ms => new Date(ms + 9 * 3600000).toISOString().slice(11, 22)

export function setupPlaylist(clock, preview) {
  const find = id => document.getElementById('playlist-' + id)
  const audio = document.createElement('audio')
  audio.id = 'playlist-audio'
  audio.preload = 'none'
  audio.volume = .8
  audio.preservesPitch = true
  document.querySelector('#stage').append(audio)

  let tracks = [], track, session, loading = false
  let run = 0, busy = false, lastDraw = 0, timer, lastCheck = -Infinity
  const view = mountPlaylist({ show, load, listen, step, toggle, seek, schedule,
    volume: level => { audio.volume = level } })
  const refresh = positionPlaylist()
  const root = document.getElementById('playlist')
  const panel = find('panel')
  const status = value => view.update({ status: value })
  const progress = () => view.progress(audio.currentTime || 0)

  function show(expand) {
    view.show(expand)
    refresh()
    find(expand ? 'drag' : 'open').focus({ preventScroll: true })
    if (expand && !tracks.length) load()
    if (expand && track) progress()
  }

  function updateControls() {
    const armed = session?.mode === 'midnight'
    const playing = !audio.paused && !audio.muted
    root.toggleAttribute('data-playing', playing)
    const label = armed ? '예약 · ' : session?.mode === 'preview' ? '미리듣기 · ' : ''
    const mini = track && (armed || playing || audio.src) ? label + track.title : ''
    view.update({ tracks, track, playing, armed, mini })
  }

  function startText() {
    const year = Number(document.body.dataset.year) || 2027
    return '서울 ' + kst(newYearTargetMs(year) - Math.round(track.cue * 1000)) + ' 시작'
  }

  async function load() {
    if (loading) return
    loading = true
    view.update({ failed: false })
    try {
      const response = await fetch('/api/playlist', {credentials:'omit', mode:'same-origin', redirect:'error'})
      if (!response.ok) throw Error()
      const { tracks: items } = await response.json()
      if (!items?.length) throw Error()
      tracks = items
      track = items[0]
      updateControls()
      status(startText() + ' · 자정에 하이라이트')
    } catch {
      view.update({ failed: true })
    } finally { loading = false }
  }

  // Each new user action invalidates pending play() callbacks from the last track.
  function cancel(stopPreview = true) {
    run++
    busy = false
    const rehearsal = session?.mode === 'preview'
    session = null
    clearInterval(timer)
    audio.pause()
    audio.muted = false
    audio.playbackRate = 1
    if (stopPreview && rehearsal) preview(null)
    updateControls()
  }

  function source(item) {
    track = item
    const path = '/api/playlist/' + item.id
    if (audio.getAttribute('src') !== path || audio.error) {
      audio.preload = 'auto'
      audio.src = path
    }
  }

  function failed() {
    cancel()
    status('재생하지 못했어요. 재생을 다시 눌러 주세요.')
    view.update({ mini: '재생 다시 시도' })
  }

  async function start(ready) {
    if (busy) return
    const token = run
    busy = true
    try {
      await audio.play()
      if (token !== run) return
      busy = false
      ready?.()
      updateControls()
    } catch {
      if (token === run) failed()
    }
  }

  function listen(item, at) {
    cancel()
    source(item)
    if (at !== undefined) audio.currentTime = at
    progress()
    updateControls()
    status(startText() + ' · 자정에 하이라이트')
    start()
  }

  function step(direction) {
    const index = (tracks.indexOf(track) + direction + tracks.length) % tracks.length
    listen(tracks[index], 0)
    const list = find('list')
    const row = list.querySelector('[data-track="' + track.id + '"]')
    if (row && !panel.hidden) list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top
  }

  function calibrate() {
    lastCheck = performance.now()
    clock.sync()
  }

  function follow(now) {
    if (!session || busy || session.preparing) return
    const live = session.mode === 'midnight'
    if (!live) now = Date.now()
    const remaining = session.target - now
    if (live && remaining > 3000 && (performance.now() - lastCheck > 120000 ||
        (!session.finalCheck && remaining < 30000 && performance.now() - lastCheck > 10000))) {
      if (remaining < 30000) session.finalCheck = true
      calibrate()
    }
    const plan = planSync({ nowMs:now, targetMs:session.target, cueSec:track.cue,
      durationSec:track.duration, currentSec:audio.currentTime, playing:!audio.paused })
    if (plan.action === 'stop') {
      cancel()
      status('재생을 마쳤어요.')
      return
    }
    if (plan.action === 'wait') {
      if (!audio.paused) audio.pause()
      const synced = clock.status().synced
      status(startText() + (synced ? ' · 서버 시각 기준' : ' · 기기 시각 기준'))
    }
    if (plan.seekSec !== null && !audio.seeking && audio.readyState >= 1) audio.currentTime = plan.seekSec
    if (audio.playbackRate !== plan.rate) audio.playbackRate = plan.rate
    if (plan.action === 'wait') return
    if (plan.action === 'play') start()
    if (live) {
      status(plan.phase === 'after' ? '새해 복 많이 받으세요!' : '자정에 맞춰 재생 중 · ' + plan.rate.toFixed(2) + '×')
      if (now > session.target + 2000 && !audio.seeking && !audio.paused && audio.readyState >= 2) {
        session = null
        clearInterval(timer)
        audio.playbackRate = 1
        updateControls()
      }
    }
  }

  function schedule(mode) {
    if (session?.mode === 'midnight') {
      cancel()
      status('자정 예약을 해제했어요.')
      return
    }
    const now = clock.now()
    const target = newYearTargetMs(Number(document.body.dataset.year))
    if (mode === 'preview' && target - now < 15000) {
      status('실제 카운트다운이 시작됩니다.')
      return
    }
    cancel()
    source(track)
    session = { mode, target, preparing:true }
    if (mode === 'midnight') calibrate()
    status('재생 준비 중…')
    const offset = mode === 'preview' ? track.cue - 10 : track.cue - (target - now) / 1000
    // Start on the click, including for a future reservation. Pause the
    // silent warm-up as soon as media is ready, keeping this element primed.
    audio.muted = true
    audio.currentTime = Math.max(0, offset)
    updateControls()
    start(() => {
      const current = Math.floor(clock.now())
      if (mode === 'preview') {
        if (target - current < 15000) {
          cancel()
          status('실제 카운트다운이 시작됩니다.')
          return
        }
        session.target = Date.now() + 10000
        status('10초 뒤 하이라이트가 시작돼요.')
        show(false)
      } else if (current < target - track.cue * 1000) {
        audio.pause()
        audio.currentTime = 0
      }
      audio.muted = false
      session.preparing = false
      if (mode === 'preview') preview(session.target - 10000)
      follow(current)
      if (session) timer = setInterval(() => follow(clock.now()), 125)
    })
  }


  function toggle() {
    if (session || !audio.paused || busy) {
      cancel()
      status('일시 정지 · ' + startText())
    } else listen(track)
  }

  function seek(pos) {
    if (session) cancel()
    source(track)
    audio.currentTime = pos
    status(startText() + ' · 자정에 하이라이트')
    progress()
  }

  audio.addEventListener('ended', () => { if (session) cancel(); else step(1) })
  audio.addEventListener('error', () => { if (audio.error) failed() })
  for (const name of ['playing', 'pause']) audio.addEventListener(name, updateControls)
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open]')) show(false)
  })
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && session?.mode === 'midnight') calibrate()
  })
  return (now, state) => {
    if (!track) return
    if (session?.mode === 'preview' && !session.preparing && !state.preview) {
      cancel(false)
      status(startText() + ' · 미리듣기 종료')
    }
    if (session?.mode === 'midnight' && !state.preview && state.phase === 'final' && !session.minimized) {
      session.minimized = true
      if (!panel.hidden) show(false)
    }
    if (session) follow(now)
    if (!panel.hidden && (now - lastDraw >= 80 || now < lastDraw)) {
      progress()
      lastDraw = now
    }
  }
}
