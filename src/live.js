import gsap from 'gsap'
import { setupBroadcast } from './broadcast.js'
import { cameras, createMonitor, videoIdFrom } from './youtube.js'
import { createChat } from './chat.js'
import { getState, splitTime } from './clock.js'

const find = selector => document.querySelector(selector)
const isRoom = value => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)

export function setupLive() {
  const body = document.body
  const picker = find('#picker')
  const url = find('#video-url')
  const panel = find('#chat')
  const theater = find('#theater')
  const switcher = find('#switch-video')
  const chat = createChat(send)
  const monitor = createMonitor(find('#monitor'), send, () => host,
    text => { find('#playback').textContent = text })
  let identityKey, initial, room, hostKey, host, socket, connected, retry, ping, clock, noteTimer, attempts, lastSeen
  const inviteUrl = () => location.origin + '/?room=' + room

  const compact = matchMedia('(max-width:890px)')
  const opener = find('#open-chat')
  const glance = find('#chat-glance')
  const broadcast = setupBroadcast(find('#broadcast'), id => pick(id))
  let motion
  function slide(element) {
    motion?.progress(1).kill()
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      motion = gsap.fromTo(element, { xPercent: 108 }, {
        xPercent: 0, duration: .58, ease: 'power4.out', clearProps: 'transform',
      })
    }
  }

  // Project the last visible message, respecting local mutes, removals and reports.
  function glanceAtChat() {
    const last = find('#messages').lastElementChild
    const text = last ? last.querySelector('.content')?.textContent || '사진을 보냈어요' :
      find('#members').classList.contains('online') ? '첫 인사를 건네 보세요' : find('#members').textContent
    glance.textContent = last ? last.querySelector('b').textContent + '  ' + text : text
  }
  const observer = new MutationObserver(glanceAtChat)
  for (const id of ['#messages', '#members']) observer.observe(find(id), { childList: true })

  function clockTick() {
    const { remaining, phase, year } = getState(Date.now())
    const [days, ...parts] = splitTime(Math.ceil(remaining / 1000) * 1000)
    const text = phase === 'celebrate' ? year + ' 새해 복 많이 받으세요!' :
      (days !== '00' ? Number(days) + '일 ' : '') + parts.slice(0, 3).join(' : ')
    for (const node of document.querySelectorAll('.mini-time')) {
      if (node.textContent !== text) node.textContent = text
    }
    body.classList.toggle('midnight', phase !== 'countdown')
  }

  function toggleChat(show) {
    panel.hidden = !show
    body.classList.toggle('chatting', show && !body.classList.contains('designing'))
    opener.setAttribute('aria-expanded', String(show))
    opener.hidden = show || room !== 'public'
    find('#toggle-chat').hidden = show
    if (show) {
      slide(panel)
      chat.bottom()
    } else if (!opener.hidden) slide(opener)
  }

  function note(message, sticky = false) {
    clearTimeout(noteTimer)
    find('#screen-note').textContent = message
    if (!sticky) noteTimer = setTimeout(() => { find('#screen-note').textContent = '' }, 3200)
  }

  function send(event) {
    if (socket?.readyState !== WebSocket.OPEN || !connected) return false
    socket.send(JSON.stringify(event))
    return true
  }

  function video({ video, serverTime }) {
    if (!video) return
    find('#screen-title').textContent = cameras[video.videoId] || 'YouTube'
    find('#external').hidden = false
    find('#external').href = 'https://www.youtube.com/watch?v=' + video.videoId
    monitor.update(video, serverTime)
  }

  function receive(data) {
    // Queue broadcasts while the server restores this tab's room-scoped pseudonym.
    if (data.type === 'hello') {
      connected = true
      attempts = 0
      initial = { hello: data, buffered: [] }
      send({ type: 'identify', key: identityKey, archive: true })
      return
    }
    if (initial) {
      if (data.type === 'error') {
        chat.warn(data.message)
        socket.close()
        return
      }
      if (data.type !== 'identity') {
        initial.buffered.push(data)
        return
      }
      const { hello, buffered } = initial
      initial = null
      note('')
      chat.hello({ ...hello, self: data.self }, room)
      chat.connection(hello.count + '명', true)
      if (hostKey) send({ type: 'host', hostKey })
      find('#sync').hidden = !!hostKey
      video(hello)
      buffered.forEach(receive)
      return
    }
    if (data.type === 'count') chat.connection(data.count + '명', true)
    if (data.type === 'video') video(data)
    if (data.type === 'host' && data.ok) {
      host = true
      chat.authorize()
      switcher.hidden = false
      find('#sync').hidden = true
    }
    if (data.type === 'error' && panel.hidden) note(data.message)
    chat.receive(data)
  }

  function offline(message) {
    connected = host = false
    switcher.hidden = true
    chat.connection(message)
  }

  function disconnect() {
    clearTimeout(retry)
    clearInterval(ping)
    if (socket) {
      socket.onclose = socket.onmessage = socket.onopen = null
      socket.close()
      socket = null
    }
    offline('연결 중')
  }

  function connect() {
    disconnect()
    const link = new URL('/api/rooms/' + room + '/socket', location.href)
    link.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    socket = new WebSocket(link)
    lastSeen = Date.now()
    socket.onmessage = event => {
      lastSeen = Date.now()
      receive(JSON.parse(event.data))
    }
    ping = setInterval(() => {
      if (Date.now() - lastSeen > 55000) socket.close()
      else send({ type: 'ping' })
    }, 24000)
    socket.onclose = event => {
      clearInterval(ping)
      if (event.code === 4004 || event.code === 4029 || ++attempts > 6) {
        offline('연결 종료')
        const reason = event.reason || '연결하지 못했어요. 잠시 후 다시 열어 주세요.'
        chat.warn(reason, true)
        if (room !== 'public') note(reason, true)
        return
      }
      offline('다시 연결 중')
      retry = setTimeout(connect, Math.min(12000, 600 * 2 ** attempts) + Math.random() * 500)
    }
  }

  function leave() {
    disconnect()
    clearInterval(clock)
    monitor.clear()
    chat.reset()
    toggleChat(false)
    theater.hidden = true
    find('#external').hidden = true
    find('#screen-title').textContent = '함께 보기'
    find('#playback').textContent = ''
    note('')
    body.classList.remove('watching', 'midnight')
    if (room && room !== 'public') history.replaceState(null, '', '/')
    room = hostKey = identityKey = initial = null
  }

  function enter(id, key) {
    leave()
    room = id
    attempts = 0
    identityKey = crypto.randomUUID()
    try {
      const name = 'author:' + room
      // Keep each room separate. Existing tabs keep their own delete capability.
      const tab = sessionStorage.getItem(name)
      const saved = localStorage.getItem(name)
      if (isRoom(tab)) identityKey = tab
      else if (isRoom(saved)) identityKey = saved
      if (!isRoom(saved)) localStorage.setItem(name, identityKey)
      sessionStorage.setItem(name, identityKey)
    } catch { /* Keep a session key in memory when storage is disabled. */ }
    find('#chat-title').textContent = room === 'public' ? '전국민 채팅방' : '초대방 채팅'
    find('#chat-guide').hidden = room !== 'public'
    chat.mail.poll()
    if (room !== 'public') {
      broadcast.pause()
      hostKey = key
      try {
        const name = 'host:' + room
        if (key) sessionStorage.setItem(name, key)
        else hostKey = sessionStorage.getItem(name)
      } catch { /* In-memory host access still works until this page closes. */ }
      history.replaceState(null, '', inviteUrl())
      theater.hidden = false
      body.classList.add('watching')
      find('#sync').hidden = true
    }
    toggleChat(room !== 'public' || !compact.matches)
    clockTick()
    clock = setInterval(clockTick, 250)
    connect()
  }

  function pick(videoId) {
    const changing = room && room !== 'public'
    find('#pick-title').textContent = changing ? '영상 변경' : '초대방 만들기'
    find('#pick-info').textContent = changing ? '참여자 모두의 화면에 새 영상이 열려요.' : '영상을 고르고 초대 링크로 친구를 불러 보세요.'
    find('#video-form button').textContent = changing ? '변경' : '방 만들기'
    find('#pick-error').textContent = ''
    url.value = videoId ? 'https://youtu.be/' + videoId : ''
    picker.showModal()
  }

  async function choose(videoId) {
    const error = find('#pick-error')
    if (!videoId) {
      error.textContent = '유튜브 영상이나 생중계 주소를 확인해 주세요.'
      url.focus()
      return
    }
    if (room && room !== 'public') {
      if (host && send({ type: 'video', videoId })) picker.close()
      else error.textContent = '방장 연결을 확인해 주세요.'
      return
    }
    const controls = picker.querySelectorAll('button:not(.quiet)')
    controls.forEach(button => { button.disabled = true })
    const cancel = new AbortController()
    picker.onclose = () => cancel.abort()
    error.textContent = '방을 여는 중…'
    try {
      const response = await fetch('/api/rooms', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId }), signal: cancel.signal,
      })
      const data = await response.json()
      if (!response.ok || !isRoom(data.room) || !data.hostKey) {
        error.textContent = data.message || '방을 만들 수 없어요.'
        return
      }
      if (picker.open) {
        picker.close()
        enter(data.room, data.hostKey)
      }
    } catch {
      error.textContent = '방을 열지 못했어요. 연결을 확인해 주세요.'
    } finally {
      controls.forEach(button => { button.disabled = false })
      picker.onclose = null
    }
  }

  function closePanel() {
    toggleChat(false)
    if (room === 'public') opener.focus({ preventScroll: true })
    else find('#toggle-chat').focus({ preventScroll: true })
  }
  opener.onclick = () => {
    if (!connected && (!socket || socket.readyState === WebSocket.CLOSED)) {
      attempts = 0
      connect()
    }
    toggleChat(true)
    find('#chat-close').focus({ preventScroll: true })
  }
  find('#chat-close').onclick = closePanel
  find('#toggle-chat').onclick = () => toggleChat(true)
  compact.addEventListener('change', () => {
    if (room === 'public') toggleChat(!compact.matches)
  })
  find('#leave').onclick = () => {
    enter('public')
    window.scrollTo(0, 0)
  }
  switcher.onclick = () => pick()
  find('#sync').onclick = monitor.sync
  find('#invite').onclick = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl())
      note('초대 링크를 복사했어요')
    } catch {
      window.prompt('이 링크를 복사해 공유하세요.', inviteUrl())
    }
  }
  find('#video-form').onsubmit = event => {
    event.preventDefault()
    choose(videoIdFrom(url.value))
  }
  picker.querySelectorAll('[data-camera]').forEach(button => {
    button.onclick = () => choose(button.dataset.camera)
  })
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || body.classList.contains('designing') || document.querySelector('dialog[open]')) return
    if (!panel.hidden && !find('#preview').classList.contains('playing')) closePanel()
  })
  window.addEventListener('pagehide', disconnect)
  window.addEventListener('pageshow', event => { if (event.persisted && room) connect() })
  window.addEventListener('online', () => { if (room && !connected) connect() })
  const id = new URLSearchParams(location.search).get('room')
  enter(isRoom(id) ? id : 'public')
  if (location.hash === '#ask-ai' || location.hash === '#ask-dev') {
    toggleChat(true)
    chat.mail.choose(location.hash.slice(5))
  }
}
