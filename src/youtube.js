const idPattern = /^[a-zA-Z0-9_-]{11}$/
const hosts = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'www.youtube-nocookie.com']

export const cameras = {
  AKcsJqkcRP0: '석촌호수',
  OCfFNf1oUFo: '잠실대교',
}

export function videoIdFrom(input) {
  const raw = input.trim()
  if (idPattern.test(raw)) return raw
  try {
    const url = new URL(raw.includes('://') ? raw : 'https://' + raw)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null
    const path = url.pathname.replace(/\/$/, '')
    let id
    if (url.hostname === 'youtu.be') id = path.slice(1)
    else if (hosts.includes(url.hostname)) {
      id = path === '/watch' ? url.searchParams.get('v') : path.match(/^\/(?:live|shorts|embed)\/([^/]+)$/)?.[1]
    }
    return id && idPattern.test(id) ? id : null
  } catch {
    return null
  }
}

// Anchor to the server snapshot and a monotonic browser clock, independent of the device timezone.
export function targetTime({ position, playing, updatedAt }, serverTime, elapsedMs) {
  return position + (playing ? Math.max(0, serverTime - updatedAt + elapsedMs) / 1000 : 0)
}

// Keep the third-party player in its own origin. The iframe protocol may change,
// so a failed handshake leaves the native controls and the watch link available.
export const embedOrigin = 'https://www.youtube-nocookie.com'
export function connectPlayer(frame, events, id = 'monitor') {
  const info = { playerState: -1, currentTime: 0 }
  const channel = 'widget'
  let ready = false
  const post = data => frame.contentWindow?.postMessage(JSON.stringify({ id, channel, ...data }), embedOrigin)
  const command = (func, ...args) => post({ event: 'command', func, args })
  const greeting = setInterval(() => post({ event: 'listening' }), 300)
  const timeout = setTimeout(() => {
    clearInterval(greeting)
    events.error('동기화 연결 실패 · 영상에서 직접 재생해 주세요')
  }, 15000)

  function receive(event) {
    if (event.origin !== embedOrigin || event.source !== frame.contentWindow || typeof event.data !== 'string') return
    let data
    try { data = JSON.parse(event.data) } catch { return }
    if (data?.id !== id) return
    if (data.event === 'initialDelivery' || data.event === 'infoDelivery') {
      for (const key of ['playerState', 'currentTime', 'duration', 'videoData']) {
        if (data.info?.[key] !== undefined) info[key] = data.info[key]
      }
    } else if (data.event === 'onReady' && !ready) {
      clearInterval(greeting)
      clearTimeout(timeout)
      ready = true
      for (const name of ['onStateChange', 'onAutoplayBlocked', 'onError']) command('addEventListener', name)
      events.ready?.()
    } else if (data.event === 'onStateChange') {
      info.playerState = data.info
      events.state?.(data.info)
    } else if (data.event === 'onAutoplayBlocked') events.error('영상에서 재생 버튼을 눌러 주세요')
    else if (data.event === 'onError') events.error('재생할 수 없어요. YouTube에서 확인해 주세요', data.info)
  }

  window.addEventListener('message', receive)
  return {
    info, command,
    destroy() {
      clearInterval(greeting)
      clearTimeout(timeout)
      window.removeEventListener('message', receive)
      frame.remove()
    },
  }
}

export function createMonitor(container, send, isHost, status) {
  let player, ready, current, received, serverTime, heartbeat, lastSent
  const live = () => cameras[current.videoId] || player.info.videoData?.isLive
  function publish() {
    if (!ready || !isHost()) return
    const { playerState, currentTime } = player.info
    if (![0, 1, 2].includes(playerState) || !Number.isFinite(currentTime)) return
    const playing = playerState === 1
    // The uptime of a live camera is not an offset into its current DVR window.
    send({ type: 'playback', videoId: current.videoId, playing, position: live() ? 0 : currentTime })
    lastSent = performance.now()
    status(playing ? '함께 재생 중' : '재생하면 모두에게 반영돼요')
  }

  function follow(force = false) {
    if (!ready || !current) return
    const { playerState: state, currentTime, duration } = player.info
    const position = targetTime(current, serverTime, performance.now() - received)
    let seek = false
    if (live()) {
      if (force && current.playing && duration > 0) player.command('seekTo', duration, true)
    } else if ((current.playing || position > 0 || state === 1 || state === 2) &&
        Math.abs(currentTime - position) > (force ? .35 : 2)) {
      player.command('seekTo', position, true)
      seek = true
    }
    if (current.playing && state !== 1 && state !== 3) player.command('playVideo')
    if (!current.playing && (seek || state === 1 || state === 3)) player.command('pauseVideo')
    status(current.playing ? '방장과 함께 재생 중' : isHost() ? '재생하면 모두에게 반영돼요' : '방장의 재생을 기다리는 중')
  }

  function clear() {
    clearInterval(heartbeat)
    ready = false
    player?.destroy()
    player = current = null
  }

  function mount(videoId) {
    const frame = document.createElement('iframe')
    const params = new URLSearchParams({ enablejsapi: 1, playsinline: 1, rel: 0, origin: location.origin })
    frame.src = embedOrigin + '/embed/' + videoId + '?' + params
    frame.title = (cameras[videoId] || '함께 보기') + ' YouTube 영상'
    frame.referrerPolicy = 'strict-origin-when-cross-origin'
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
    frame.allowFullscreen = true
    container.replaceChildren(frame)
    status('플레이어 연결 중')
    player = connectPlayer(frame, {
      ready() {
        ready = true
        lastSent = performance.now()
        if (!isHost()) player.command('mute')
        if (isHost() && player.info.playerState === 1) publish()
        else follow(true)
        heartbeat = setInterval(() => {
          if (player.info.playerState === 1 && performance.now() - lastSent > 4500) publish()
        }, 1000)
      },
      state(state) {
        if (state === 3) status('영상 불러오는 중…')
        else if (state === -1) status('재생이 멈췄어요. YouTube 연결을 확인해 주세요')
        else if (isHost()) publish()
        else if (state === 1 && !current.playing) player.command('pauseVideo')
        else if (state === 1) status('함께 재생 중')
      },
      error: status,
    })
  }

  return {
    update(video, now) {
      const changed = current?.videoId !== video.videoId
      const resume = video.playing && !current?.playing
      if (changed) clear()
      current = video
      serverTime = now
      received = performance.now()
      if (changed) mount(video.videoId)
      else if (!isHost()) follow(resume || !video.playing)
    },
    sync: () => follow(true),
    clear,
  }
}
