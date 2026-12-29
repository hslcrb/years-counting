import gsap from 'gsap'
import { cameras, connectPlayer, embedOrigin } from './youtube.js'
import './broadcast.css'

const stations = [
  ...Object.entries(cameras).map(([video, name]) => ({
    name, video, source: 'GiGAeyes Live TV',
    art: video === 'AKcsJqkcRP0' ? '/lake.svg' : '/bridge.svg',
    href: 'https://www.youtube.com/watch?v=' + video,
  })),
  {
    name: 'KBS 뉴스', source: 'KBS', channel: 'UCcQTRi69dsVYHN3exePtZ1A',
    feed: 'https://news.kbs.co.kr/youtube/youtubeLiveInformation.json',
    href: 'https://news.kbs.co.kr/news/pc/news24/news24.html',
  },
  {
    name: 'SBS 뉴스', source: 'SBS', channel: 'UCkinYTS9IHqOEwR1Sze2JTw',
    feed: 'https://api-gw.sbsdlab.co.kr/v1/news_front_api/live/live_list',
    href: 'https://news.sbs.co.kr/news/live.do',
  },
]

// Restrict embeds to an active video from the broadcaster's own channel.
// Preserve editorial order for ties and never change on a list reorder alone.
function selectVideo(items, channel, current) {
  let candidate = '', highest = -1
  for (const { id, snippet } of items) {
    if (snippet?.channelId !== channel || snippet.liveBroadcastContent !== 'live' ||
        typeof id?.videoId !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(id.videoId)) continue
    const title = snippet.title || ''
    if (/테스트|\b(?:obs|test)\b|퀴즈/i.test(title)) continue
    const score = /카운트\s*다운|제야의?\s*(?:종|타종)|보신각|해넘이|해돋이|일출\s*중계|새해\s*맞이|불꽃\s*(?:축제|쇼)|countdown/i.test(title) ? 2
      : /뉴스\s*24|24\s*시(?:간)?\s*뉴스|news\s*(?:live\s*)?24/i.test(title) ? 1 : 0
    if (score > highest || (score === highest && id.videoId === current)) {
      candidate = id.videoId
      highest = score
    }
  }
  return candidate
}

const number = index => String(index + 1).padStart(2, '0')
const arrow = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-8-8 8 8-8 8"/></svg>'
const external = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 15 15 5M5 5h10v10"/></svg>'

export function setupBroadcast(root, openRoom) {
  root.setAttribute('aria-label', '라이브 채널')
  root.setAttribute('aria-roledescription', '슬라이드')
  root.innerHTML = `
    <div class="tv-deck">
      <div class="tv-top">
        <div class="tv-heading" aria-live="polite" aria-atomic="true">
          <span class="tv-tag">LIVE</span>
          <h2></h2>
        </div>
        <button type="button" id="broadcast-room" aria-haspopup="dialog">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="9" cy="7.5" r="4"/><path d="M2 20a7 7 0 0 1 14 0m3-12v6m-3-3h6"/>
          </svg>초대방 만들기
        </button>
      </div>
      <div class="tv-screen" id="broadcast-screen">
        <div class="tv-slot"></div>
        <div class="tv-standby">
          <strong role="status"></strong>
          <div hidden><button type="button">다시 연결</button><a target="_blank" rel="noopener noreferrer"></a></div>
        </div>
      </div>
      <div class="tv-dial" role="group" aria-label="채널 선택" aria-keyshortcuts="ArrowLeft ArrowRight">
        <button type="button" id="broadcast-prev" aria-label="이전 채널" title="이전 채널 (←)">${arrow}</button>
        ${stations.map(({ name, art, source }, i) => `
          <button type="button" data-station="${i}" aria-label="${name}" aria-controls="broadcast-screen">
            <span aria-hidden="true" class="tv-art">${art ? `<img alt="" src="${art}">` : source}</span>
            <span class="tv-label"><small>CH ${number(i)}</small><b>${name}</b></span>
          </button>`).join('')}
        <button type="button" id="broadcast-next" aria-label="다음 채널" title="다음 채널 (→)">${arrow}</button>
      </div>
      <div class="tv-meta">
        <a target="_blank" rel="noopener noreferrer"><span></span>${external}</a>
        <span class="tv-tip"><kbd>←</kbd><kbd>→</kbd> 채널 변경</span>
        <span class="tv-touch">좌우로 밀어 채널 변경</span>
      </div>
    </div>`
  const find = selector => root.querySelector(selector)
  const slot = find('.tv-slot')
  const standby = find('.tv-standby')
  const retry = find('.tv-standby button')
  const dial = find('.tv-dial')
  const buttons = [...dial.querySelectorAll('[data-station]')]
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let active = 0, visible = false, video = '', request, timer, player

  function releasePlayer() {
    player?.destroy()
    player = null
  }

  function clear() {
    clearTimeout(timer)
    request?.abort()
    request = null
    releasePlayer()
    video = ''
  }

  function wait(message, failed = false) {
    standby.hidden = false
    retry.parentElement.hidden = !failed
    const link = find('.tv-standby a')
    link.href = video ? 'https://www.youtube.com/watch?v=' + video : stations[active].href
    link.textContent = video ? 'YouTube에서 열기 ↗' : '공식 라이브 열기 ↗'
    find('.tv-standby strong').textContent = message
  }

  function embed(id) {
    releasePlayer()
    const frame = document.createElement('iframe')
    const params = new URLSearchParams({ enablejsapi: 1, playsinline: 1, rel: 0, origin: location.origin })
    frame.title = stations[active].name + ' YouTube 라이브'
    frame.referrerPolicy = 'strict-origin-when-cross-origin'
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
    frame.src = embedOrigin + '/embed/' + id + '?' + params
    video = id
    standby.hidden = true
    slot.replaceChildren(frame)
    // An unavailable embed can still produce HTTP 200. Only explicit player
    // errors replace its native controls. A handshake timeout leaves them intact.
    player = connectPlayer(frame, {
      error(_message, code) {
        if (!Number.isFinite(code)) return
        releasePlayer()
        wait('이 화면에서 재생할 수 없어요', true)
      },
    }, 'broadcast')
  }

  async function tune() {
    if (!visible || document.hidden || document.body.matches('.watching,.designing')) return
    const station = stations[active]
    if (station.video) {
      embed(station.video)
      return
    }
    if (!video) wait(station.name + ' 생방송을 찾고 있어요')
    const controller = request = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 6000)
    try {
      const result = await fetch(station.feed, {
        signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      })
      if (!result.ok) throw new Error('offline')
      const { items } = await result.json()
      if (controller !== request || controller.signal.aborted) return
      const next = selectVideo(items, station.channel, video)
      if (!next) {
        releasePlayer()
        video = ''
        wait('지금은 공개 중인 생방송이 없어요', true)
      } else if (next !== video) embed(next)
    } catch {
      // A brief network outage should not interrupt a playing broadcast.
      if (!video && controller === request) wait('방송 목록을 가져오지 못했어요', true)
    } finally {
      clearTimeout(timeout)
      if (controller === request && visible) timer = setTimeout(tune, 90000)
    }
  }

  function select(index, direction = 0) {
    clear()
    active = (index + stations.length) % stations.length
    const station = stations[active]
    find('h2').textContent = station.name
    find('.tv-meta a').href = station.href
    find('.tv-meta a span').textContent = station.channel ? station.source + ' 공식 라이브' : station.source + ' · YouTube'
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(active === i)))
    wait(station.name + ' 연결 중')
    if (direction && !reduce.matches) {
      gsap.fromTo([find('h2'), find('.tv-screen')], { xPercent: 3 * direction, opacity: .33 },
        { xPercent: 0, opacity: 1, duration: .33, ease: 'power3.out', overwrite: true, clearProps: 'transform,opacity' })
    }
    // Coalesce rapid key presses so intermediate channels never fetch or play.
    if (visible) timer = setTimeout(tune, 140)
  }
  const step = direction => select(active + direction, direction)
  buttons.forEach((button, i) => {
    button.onclick = () => { if (i !== active) select(i, Math.sign(i - active)) }
  })
  find('#broadcast-prev').onclick = () => step(-1)
  find('#broadcast-next').onclick = () => step(1)
  find('#broadcast-room').onclick = () => openRoom(stations[active].video || video)
  retry.onclick = () => select(active)
  document.addEventListener('keydown', event => {
    if (!visible || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey || document.querySelector('dialog[open]') ||
      document.body.matches('.watching,.designing') ||
      event.target.closest('input,select,textarea,[contenteditable],#chat')) return
    const focus = dial.contains(event.target)
    const { key } = event
    const next = key === 'ArrowRight' || (focus && key === 'ArrowDown')
    const prev = key === 'ArrowLeft' || (focus && key === 'ArrowUp')
    if (!next && !prev) return
    event.preventDefault()
    step(next ? 1 : -1)
    if (event.target.matches('[data-station]')) buttons[active].focus({ preventScroll: true })
  })

  // Swipes on the strip and surrounding space never cover the YouTube controls.
  let start
  root.addEventListener('touchstart', event => {
    start = event.touches.length === 1 ? event.touches[0] : null
  }, { passive: true })
  root.addEventListener('touchend', event => {
    if (!start) return
    const { clientX, clientY } = event.changedTouches[0]
    const x = clientX - start.clientX
    const y = clientY - start.clientY
    start = null
    if (Math.abs(x) > Math.max(46, Math.abs(y) * 1.6)) step(x < 0 ? 1 : -1)
  }, { passive: true })

  select(0)
  const observer = new IntersectionObserver(([entry]) => {
    const next = entry.intersectionRatio >= .25
    if (next === visible) return
    visible = next
    if (visible) tune()
    else clear()
  }, { threshold: .25 })
  observer.observe(find('.tv-screen'))
  document.addEventListener('visibilitychange', () => {
    clear()
    if (!document.hidden && visible) tune()
  })
  return { pause: clear }
}
