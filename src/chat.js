import { prepareAttachment } from './attachment.js'

const find = selector => document.querySelector(selector)
const time = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function element(type, className, text = '') {
  const node = document.createElement(type)
  node.className = className
  node.textContent = text
  return node
}

export function createChat(send) {
  const chat = find('#chat')
  const thread = find('#thread')
  const feed = find('#messages')
  const input = find('#message')
  const draft = find('#draft')
  const image = find('#draft-image')
  const zoom = find('#zoom')
  const latest = find('#latest')
  const muted = new Set()
  let self, room, host, online, preparing, revision = 0
  let pending, timer

  function warn(text, sticky = false) {
    clearTimeout(timer)
    find('#chat-error').textContent = text
    if (!sticky) timer = setTimeout(() => warn('', true), 4500)
  }
  function bottom() {
    thread.scrollTop = thread.scrollHeight
    latest.hidden = true
  }
  function nearEnd() {
    return thread.scrollHeight - thread.scrollTop - thread.clientHeight < 48
  }
  thread.onscroll = () => { if (nearEnd()) latest.hidden = true }
  latest.onclick = bottom
  zoom.onclose = () => zoom.querySelector('img').removeAttribute('src')
  zoom.onclick = () => zoom.close()

  function append(message) {
    const { author, id, at, text } = message
    if (muted.has(author.id)) return
    const mine = author.id === self.id
    const pinned = nearEnd() || mine || chat.hidden
    const row = element('div', 'entry' + (mine ? ' mine' : ''))
    row.id = 'msg-' + id
    row.dataset.author = author.id
    row.style.setProperty('--hue', parseInt(author.id.slice(0, 4), 16) % 360)
    const avatar = element('span', 'avatar', author.name[0])
    avatar.ariaHidden = 'true'
    const body = element('div', 'line')
    const label = element('div', 'byline')
    label.append(element('b', '', author.name + (mine ? ' · 나' : '')), element('span', '', time.format(at)))
    body.append(label)
    if (text) body.append(element('span', 'content', text))
    if (message.image) {
      const thumb = element('button', 'thumbnail')
      const photo = new Image()
      photo.alt = '첨부 이미지'
      photo.loading = 'lazy'
      photo.src = '/api/rooms/' + room + '/media/' + id
      photo.onerror = () => thumb.replaceWith(element('span', 'unavailable', '이미지를 불러올 수 없어요'))
      thumb.append(photo)
      thumb.onclick = () => {
        zoom.querySelector('img').src = photo.src
        zoom.showModal()
      }
      body.append(thumb)
    }
    const remove = element('button', 'delete quiet', '삭제')
    remove.hidden = !mine && !host
    remove.onclick = () => send({ type: 'delete', id })
    label.append(remove)
    if (!mine) {
      const mute = element('button', 'mute quiet', '숨김')
      mute.title = author.name + '님의 메시지를 이 화면에서 숨기기'
      mute.onclick = () => {
        muted.add(author.id)
        for (const entry of [...feed.children]) {
          if (entry.dataset.author === author.id) entry.remove()
        }
        warn(author.name + '님의 메시지를 숨겼어요')
      }
      label.append(mute)
    }
    row.append(avatar, body)
    feed.append(row)
    if (pinned) bottom()
    else latest.hidden = false
  }

  function refresh() {
    const length = [...input.value].length
    find('.help span').textContent = length + ' / 300'
    find('.help').classList.toggle('over', length > 300)
    find('#send').disabled = !online || !!pending || preparing || length > 300 || (!input.value.trim() && draft.hidden)
    find('#attach').disabled = preparing || !!pending
    input.readOnly = !!pending
  }
  function discard() {
    revision++
    preparing = false
    image.removeAttribute('src')
    draft.hidden = true
    refresh()
  }
  function reset() {
    self = undefined
    pending = null
    input.value = ''
    muted.clear()
    feed.replaceChildren()
    latest.hidden = true
    find('#name').textContent = ''
    discard()
    warn('', true)
    if (zoom.open) zoom.close()
  }
  async function attach(file) {
    if (!file || pending) return
    discard()
    const ticket = ++revision
    preparing = true
    refresh()
    try {
      const data = await prepareAttachment(file)
      if (ticket !== revision) return
      image.src = data
      draft.hidden = false
      warn('', true)
    } catch (error) {
      if (ticket === revision) warn(error.message)
    } finally {
      if (ticket === revision) {
        preparing = false
        refresh()
      }
    }
  }
  find('#attach').onclick = () => find('#file').click()
  find('#file').onchange = event => {
    attach(event.target.files[0])
    event.target.value = ''
  }
  find('#draft button').onclick = discard
  input.onpaste = event => {
    if (!event.clipboardData.files.length) return
    event.preventDefault()
    attach(event.clipboardData.files[0])
  }
  chat.ondragover = event => event.preventDefault()
  chat.ondrop = event => {
    event.preventDefault()
    attach(event.dataTransfer.files[0])
  }
  input.oninput = refresh
  input.onkeydown = event => {
    if (event.isComposing && event.key === 'Enter') event.preventDefault()
  }
  find('#compose').onsubmit = event => {
    event.preventDefault()
    if (find('#send').disabled) return
    const message = { type: 'chat', text: input.value.trim() }
    if (!draft.hidden) message.image = image.src
    if (send(message)) {
      pending = message
      refresh()
    }
    input.focus()
  }

  return {
    reset, warn, bottom,
    connection(text, connected = false) {
      online = connected
      if (!online) pending = null
      find('#members').textContent = text
      find('#members').classList.toggle('online', online)
      refresh()
    },
    hello(data, name) {
      room = name
      self = data.self
      host = false
      warn('', true)
      find('#name').textContent = self.name + (room === 'public' ? ' · 공개 채팅' : ' · 초대방')
      feed.replaceChildren()
      data.messages.forEach(append)
      bottom()
    },
    authorize() {
      host = true
      find('#name').textContent = self.name + ' · 방장'
      feed.querySelectorAll('.delete').forEach(button => { button.hidden = false })
    },
    receive(data) {
      if (data.type === 'delete') {
        if (zoom.open && zoom.querySelector('img').src.endsWith('/' + data.id)) zoom.close()
        document.getElementById('msg-' + data.id)?.remove()
      }
      if (data.type === 'error') {
        pending = null
        warn(data.message)
        refresh()
      }
      if (data.type === 'chat') {
        if (data.message.author.id === self.id && pending) {
          pending = null
          input.value = ''
          discard()
        }
        append(data.message)
      }
    },
  }
}
