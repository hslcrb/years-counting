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

let sdk
function loadPlayer() {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  return sdk ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    const timeout = setTimeout(failed, 12000)
    function failed() {
      clearTimeout(timeout)
      sdk = null
      script.remove()
      reject(new Error('동기화 연결을 확인해 주세요.'))
    }
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timeout)
      resolve(window.YT)
    }
    script.src = 'https://www.youtube.com/iframe_api'
    script.onerror = failed
    document.head.append(script)
  })
}

export function createMonitor(container, send, isHost, status) {
  let player, ready, current, received, serverTime, generation = 0
  let lastSent = 0, heartbeat

  function publish() {
    if (!ready || !isHost()) return
    const state = player.getPlayerState()
    if (![0, 1, 2].includes(state)) return
    const position = player.getCurrentTime()
    if (!Number.isFinite(position)) return
    const live = cameras[current.videoId] || player.getVideoData?.()?.isLive
    // A live camera can have been running for months. Never treat its uptime as a VOD offset.
    send({ type: 'playback', videoId: current.videoId, playing: state === 1, position: live ? 0 : position })
    lastSent = performance.now()
    status(state === 1 ? '함께 재생 중' : '재생하면 모두에게 반영돼요')
  }

  function follow(force = false) {
    if (!ready || !current) return
    const state = player.getPlayerState()
    const position = targetTime(current, serverTime, performance.now() - received)
    const live = cameras[current.videoId] || player.getVideoData?.()?.isLive
    if (live) {
      if (force && current.playing && player.getDuration() > 0) player.seekTo(player.getDuration(), true)
    } else if ((current.playing || position > 0 || state === 1 || state === 2) &&
        Math.abs(player.getCurrentTime() - position) > (force ? .35 : 2)) {
      player.seekTo(position, true)
    }
    if (current.playing && state !== 1 && state !== 3) player.playVideo()
    if (!current.playing && (state === 1 || state === 3)) player.pauseVideo()
    status(current.playing ? '방장과 함께 재생 중' : isHost() ? '재생하면 모두에게 반영돼요' : '방장의 재생을 기다리는 중')
  }

  function clear() {
    generation++
    clearInterval(heartbeat)
    ready = false
    player?.destroy()
    player = current = null
    container.replaceChildren()
  }

  async function mount(videoId) {
    const token = generation
    const frame = document.createElement('iframe')
    const params = new URLSearchParams({ enablejsapi: 1, playsinline: 1, rel: 0, origin: location.origin })
    frame.src = 'https://www.youtube-nocookie.com/embed/' + videoId + '?' + params
    frame.title = (cameras[videoId] || '함께 보기') + ' YouTube 영상'
    frame.referrerPolicy = 'strict-origin-when-cross-origin'
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
    frame.allowFullscreen = true
    container.replaceChildren(frame)
    status('플레이어 연결 중')
    try {
      const YT = await loadPlayer()
      if (generation !== token) return
      player = new YT.Player(frame, { events: {
        onReady() {
          if (generation !== token) return
          ready = true
          if (!isHost()) player.mute()
          follow(true)
          heartbeat = setInterval(() => {
            if (player.getPlayerState() === 1 && performance.now() - lastSent > 4500) publish()
          }, 1000)
        },
        onStateChange({ data }) {
          if (!ready || generation !== token) return
          if (isHost()) publish()
          else if (data === 1) status('함께 재생 중')
        },
        onAutoplayBlocked() {
          if (generation === token) status('영상에서 재생 버튼을 눌러 주세요')
        },
        onError() {
          if (generation === token) status('재생할 수 없어요. YouTube에서 확인해 주세요')
        },
      } })
    } catch {
      if (generation === token) status('동기화 연결 실패 · 영상에서 직접 재생해 주세요')
    }
  }

  return {
    update(video, now) {
      const changed = current?.videoId !== video.videoId
      if (changed) clear()
      current = video
      serverTime = now
      received = performance.now()
      if (changed) mount(video.videoId)
      else if (!isHost()) follow()
    },
    sync: () => follow(true),
    clear,
  }
}
