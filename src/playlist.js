import { newYearTargetMs, planSync } from './midnight-sync.js'
import { icon, mountPlaylist } from './playlist-view.js'
import { positionPlaylist } from './playlist-position.js'
import './playlist.css'

const stamp = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const kst = ms => new Date(ms + 9 * 3600000).toISOString().slice(11, 22)
const setText = (node, value) => { if (node.textContent !== value) node.textContent = value }

export function setupPlaylist(clock, preview) {
  mountPlaylist()
  const refresh = positionPlaylist()
  const find = id => document.getElementById('playlist-' + id)
  const root = document.getElementById('playlist')
  const open = find('open'), panel = find('panel'), search = find('query'), list = find('list')
  const audio = find('audio'), play = find('play'), arm = find('arm'), rehearse = find('rehearse')
  const seek = find('seek'), status = find('status'), volume = find('volume')
  audio.volume = Number(volume.value)
  audio.preservesPitch = true
  let tracks = [], rows = [], track, session, loading = false
  let run = 0, busy = false, lastDraw = 0, timer, lastCheck = -Infinity

  function show(expand) {
    open.hidden = expand
    panel.hidden = !expand
    open.setAttribute('aria-expanded', String(expand))
    refresh()
    const focus = expand ? find('drag') : open
    focus.focus({ preventScroll:true })
    if (expand && !tracks.length) load()
    if (expand && track) progress()
  }

  function updateControls() {
    const armed = session?.mode === 'midnight'
    const playing = !audio.paused && !audio.muted
    const active = armed || playing
    root.toggleAttribute('data-playing', playing)
    play.innerHTML = icon(active ? 'pause' : 'play')
    play.setAttribute('aria-label', armed ? '예약 해제' : playing ? '일시 정지' : '재생')
    arm.setAttribute('aria-pressed', String(armed))
    arm.querySelector('span').textContent = armed ? '예약 해제' : '자정에 맞추기'
    rehearse.disabled = armed
    const label = armed ? '예약 · ' : session?.mode === 'preview' ? '미리듣기 · ' : ''
    find('mini').textContent = track && (active || audio.src) ? label + track.title : '새해 첫 곡 고르기'
  }

  function progress() {
    const current = audio.currentTime || 0
    seek.value = current
    setText(find('elapsed'), stamp(current))
    root.style.setProperty('--pl-progress', Math.min(100, current / track.duration * 100) + '%')
  }

  function startText() {
    return '서울 ' + kst(newYearTargetMs(2027) - Math.round(track.cue * 1000)) + ' 시작'
  }

  function select(item) {
    track = item
    for (const row of rows) row.setAttribute('aria-current', String(row.dataset.track === String(item.id)))
    find('title').textContent = item.title
    find('artist').textContent = item.artist || 'Track ' + item.id
    find('duration').textContent = stamp(item.duration)
    find('cue').textContent = '✦ 하이라이트 ' + stamp(item.cue) + item.cue.toFixed(2).slice(-3)
    seek.max = item.duration
    root.style.setProperty('--pl-cue', item.cue / item.duration * 100 + '%')
    find('wave').replaceChildren(...item.wave.map(value => {
      const bar = document.createElement('i')
      bar.style.height = Math.max(4, value) + '%'
      return bar
    }))
    status.textContent = startText() + ' · 자정에 하이라이트'
    progress()
    updateControls()
  }

  function filter() {
    const term = normalize(search.value)
    const numeric = /^\d+$/.test(term)
    let count = 0
    for (const row of rows) {
      row.hidden = numeric ? Number(row.dataset.track) !== Number(term) : !row.searchKey.includes(term)
      if (!row.hidden) count++
    }
    find('count').textContent = count + '곡'
    list.scrollTop = 0
    list.querySelector('p').hidden = count > 0
  }

  async function load() {
    if (loading) return
    loading = true
    find('retry').hidden = true
    find('loading').textContent = '곡 목록을 불러오는 중…'
    try {
      const response = await fetch('/api/playlist', {credentials:'omit', mode:'same-origin', redirect:'error'})
      if (!response.ok) throw Error()
      const { tracks: items } = await response.json()
      if (!items?.length) throw Error()
      rows = items.map(item => {
        const row = document.createElement('button')
        row.dataset.track = item.id
        row.searchKey = normalize([item.title, item.artist, ...item.aliases].join(' '))
        row.innerHTML = '<span></span><span><strong></strong><small></small></span><span></span>'
        row.firstChild.textContent = String(item.id).padStart(2, '0')
        row.querySelector('strong').textContent = item.title
        row.querySelector('small').textContent = item.artist
        row.lastChild.textContent = stamp(item.duration)
        row.addEventListener('click', () => listen(item, 0))
        return row
      })
      const empty = document.createElement('p')
      empty.textContent = '검색한 곡이 없어요.'
      list.replaceChildren(...rows, empty)
      tracks = items
      filter()
      select(tracks[0])
      find('loading').hidden = true
      find('content').hidden = false
      refresh()
    } catch {
      find('loading').textContent = '곡 목록을 가져오지 못했어요.'
      find('retry').hidden = false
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
    if (item !== track) select(item)
    const path = '/api/playlist/' + item.id
    if (audio.getAttribute('src') !== path || audio.error) {
      audio.preload = 'auto'
      audio.src = path
    }
  }

  function failed() {
    cancel()
    status.textContent = '재생하지 못했어요. 재생을 다시 눌러 주세요.'
    find('mini').textContent = '재생 다시 시도'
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
    status.textContent = startText() + ' · 자정에 하이라이트'
    start()
  }

  function step(direction) {
    const index = (tracks.indexOf(track) + direction + tracks.length) % tracks.length
    listen(tracks[index], 0)
    const row = rows[index]
    if (!row.hidden) list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top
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
      status.textContent = '재생을 마쳤어요.'
      return
    }
    if (plan.action === 'wait') {
      if (!audio.paused) audio.pause()
      const synced = clock.status().synced
      setText(status, startText() + (synced ? ' · 서버 시각 기준' : ' · 기기 시각 기준'))
    }
    if (plan.seekSec !== null && !audio.seeking && audio.readyState >= 1) audio.currentTime = plan.seekSec
    if (audio.playbackRate !== plan.rate) audio.playbackRate = plan.rate
    if (plan.action === 'wait') return
    if (plan.action === 'play') start()
    if (live) {
      setText(status, plan.phase === 'after' ? '새해 복 많이 받으세요!' : '자정에 맞춰 재생 중 · ' + plan.rate.toFixed(2) + '×')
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
      status.textContent = '자정 예약을 해제했어요.'
      return
    }
    const now = clock.now()
    const target = newYearTargetMs(Number(document.body.dataset.year))
    if (mode === 'preview' && target - now < 15000) {
      status.textContent = '실제 카운트다운이 시작됩니다.'
      return
    }
    cancel()
    source(track)
    session = { mode, target, preparing:true }
    if (mode === 'midnight') calibrate()
    status.textContent = '재생 준비 중…'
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
          status.textContent = '실제 카운트다운이 시작됩니다.'
          return
        }
        session.target = Date.now() + 10000
        status.textContent = '10초 뒤 하이라이트가 시작돼요.'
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

  open.addEventListener('click', () => show(true))
  find('close').addEventListener('click', () => show(false))
  find('retry').addEventListener('click', load)
  search.addEventListener('input', filter)
  play.addEventListener('click', () => {
    if (session || !audio.paused || busy) {
      cancel()
      status.textContent = '일시 정지 · ' + startText()
    } else listen(track)
  })
  find('prev').addEventListener('click', () => step(-1))
  find('next').addEventListener('click', () => step(1))
  find('cue').addEventListener('click', () => listen(track, track.cue))
  volume.addEventListener('input', () => { audio.volume = Number(volume.value) })
  seek.addEventListener('input', () => {
    const pos = Number(seek.value)
    if (session) cancel()
    source(track)
    audio.currentTime = pos
    status.textContent = startText() + ' · 자정에 하이라이트'
    progress()
  })
  arm.addEventListener('click', () => schedule('midnight'))
  rehearse.addEventListener('click', () => schedule('preview'))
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
      status.textContent = startText() + ' · 미리듣기 종료'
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
