import { mailComposer } from './mail.js'
import { prepareAttachment } from './attachment.js'
import { setupChatImages } from './chat-images.js'
import './chat-media.css'

const find = selector => document.querySelector(selector)
const time = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

const day = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short' })
function sentAt(at) {
  return (day.format(at) === day.format(Date.now()) ? '' : day.format(at) + ' ') + time.format(at)
}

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
  const messages = new Map()
  const muted = new Set()
  const reported = new Set()
  const restore = element('button', 'chat-restore quiet')
  const privacy = element('button', 'chat-privacy quiet')
  const photos = setupChatImages({ source, reuse, attach, warn })
  let imagesHidden = false
  try { imagesHidden = sessionStorage.getItem('chat-hide-images') === '1' } catch { /* Use memory only. */ }
  restore.hidden = true
  const earlier = element('button', 'chat-earlier quiet', '이전 대화 보기 ↑')
  earlier.hidden = true
  let before, loading
  function cursor(next) {
    before = next
    loading = false
    earlier.disabled = !online
    earlier.hidden = !before
  }
  earlier.onclick = () => {
    if (!before || loading || !send({ type: 'history', before })) return
    earlier.disabled = loading = true
  }
  thread.prepend(restore, earlier)
  privacy.type = 'button'
  find('#name').after(privacy)
  const confirm = element('dialog', 'chat-report')
  confirm.setAttribute('aria-labelledby', 'report-title')
  const title = element('h2', '', '이 메시지를 신고할까요?')
  title.id = 'report-title'
  const cancel = element('button', '', '취소')
  const submit = element('button', '', '신고하고 숨기기')
  const actions = element('div', 'report-actions')
  actions.append(cancel, submit)
  confirm.append(title, element('p', '',
    '비방, 위협, 도배가 담긴 글이나 사진을 신고해 주세요. 내 화면에서는 바로 숨기고, 서로 다른 네트워크 3곳에서 신고하면 공개방에서도 삭제해요.'), actions)
  document.body.append(confirm)
  cancel.onclick = () => confirm.close()
  for (const dialog of [zoom, confirm]) {
    dialog.onkeydown = event => {
      if (event.key === 'Escape') event.stopPropagation()
    }
    dialog.onclick = event => {
      if (event.target !== dialog) return
      const r = dialog.getBoundingClientRect()
      if (event.clientX < r.left || event.clientY < r.top || event.clientX > r.right || event.clientY > r.bottom) dialog.close()
    }
  }
  submit.onclick = () => {
    const id = confirm.dataset.id
    confirm.close()
    if (!send({ type: 'report', id })) warn('채팅 연결 후 다시 신고해 주세요.')
  }
  let self, room, host, online, preparing, revision = 0
  let pending, timer, reference
  const mail = mailComposer({ input, warn, refresh, blocked: () => !!pending })

  function source(id) {
    const message = messages.get(id)
    if (!message?.image || muted.has(message.author.id) || reported.has(id)) return
    const mediaId = message.mediaId || id
    return { id, mediaId, mime: message.mediaType, url: '/api/rooms/' + room + '/media/' + mediaId }
  }

  function reuse(item) {
    if (mail.active) return warn('질문에는 사진을 첨부할 수 없어요.')
    if (!item || pending) return
    discard()
    reference = item.mediaId
    image.src = item.url
    draft.hidden = false
    warn('', true)
    refresh()
    input.focus({ preventScroll: true })
  }

  function checkReference() {
    if (!reference || [...messages.keys()].some(id => source(id)?.mediaId === reference)) return
    discard()
    warn('첨부한 원본이 더 이상 채팅에 남아 있지 않아요.')
  }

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

  function updatePrivacy() {
    privacy.textContent = imagesHidden ? '사진 표시' : '사진 가리기'
    privacy.title = imagesHidden ? '이 탭에서 채팅 사진과 GIF 다시 보기' : '이 탭에서 채팅 사진과 GIF 숨기기'
  }
  updatePrivacy()

  function remember() {
    restore.hidden = !muted.size
    restore.textContent = '숨긴 ' + muted.size + '명 다시 보기'
    try {
      sessionStorage.setItem('chat-safety:' + room, JSON.stringify({ muted: [...muted], reported: [...reported] }))
    } catch { /* Retain in memory if storage is unavailable. */ }
  }

  function readSafety() {
    try {
      const saved = JSON.parse(sessionStorage.getItem('chat-safety:' + room))
      for (const id of saved?.muted || []) muted.add(id)
      for (const id of saved?.reported || []) reported.add(id)
    } catch { /* Ignore corrupted local preferences. */ }
    remember()
  }

  function redraw() {
    feed.replaceChildren()
    messages.forEach(item => append(item))
    bottom()
  }

  privacy.onclick = () => {
    imagesHidden = !imagesHidden
    if (imagesHidden && reference) discard()
    try { sessionStorage.setItem('chat-hide-images', imagesHidden ? '1' : '0') } catch { /* Memory only. */ }
    updatePrivacy()
    redraw()
  }
  restore.onclick = () => {
    muted.clear()
    remember()
    redraw()
    privacy.focus({ preventScroll: true })
  }

  function append(message, fragment) {
    const { author, id, at, text } = message
    if (muted.has(author.id) || reported.has(id)) return
    const mine = author.id === self.id
    const pinned = !fragment && (nearEnd() || mine || chat.hidden)
    const row = element('div', 'entry' + (mine ? ' mine' : ''))
    row.id = 'msg-' + id
    row.dataset.author = author.id
    row.style.setProperty('--hue', parseInt(author.id.slice(0, 4), 16) % 360)
    const avatar = element('span', 'avatar', author.name[0])
    avatar.ariaHidden = 'true'
    const body = element('div', 'line')
    const label = element('div', 'byline')
    label.append(element('b', '', author.name + (mine ? ' · 나' : '')), element('span', '', sentAt(at)))
    body.append(label)
    if (text) body.append(element('span', 'content', text))
    if (message.image && imagesHidden) body.append(element('span', 'unavailable', '사진을 가렸어요'))
    if (message.image && !imagesHidden) {
      const thumb = element('button', 'thumbnail')
      thumb.setAttribute('aria-haspopup', 'dialog')
      thumb.setAttribute('aria-label', author.name + '님의 첨부 이미지 크게 보기')
      const photo = new Image()
      photo.alt = '첨부 이미지'
      photo.loading = 'lazy'
      photo.src = source(id).url
      photo.onerror = () => thumb.replaceWith(element('span', 'unavailable', '이미지를 불러올 수 없어요'))
      thumb.append(photo)
      photos.bind(thumb, photo, id)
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
        if (muted.size >= 80) muted.delete(muted.values().next().value)
        muted.add(author.id)
        remember()
        for (const entry of [...feed.children]) {
          if (entry.dataset.author === author.id) entry.remove()
        }
        checkReference()
        warn(author.name + '님의 메시지를 숨겼어요')
      }
      label.append(mute)
      if (room === 'public') {
        const report = element('button', 'report quiet', '신고')
        report.setAttribute('aria-haspopup', 'dialog')
        report.setAttribute('aria-label', author.name + '님의 메시지 신고')
        report.onclick = () => {
          confirm.dataset.id = id
          confirm.showModal()
        }
        label.append(report)
      }
    }
    row.append(avatar, body)
    if (fragment) return fragment.append(row)
    feed.append(row)
    if (pinned) bottom()
    else latest.hidden = false
  }

  function refresh() {
    const length = [...input.value].length
    find('.help span').textContent = length + ' / 300'
    find('.help').classList.toggle('over', length > 300)
    find('#send').disabled = length > 300 || (mail.active
      ? mail.busy || !input.value.trim()
      : !online || !!pending || preparing || (!input.value.trim() && draft.hidden))
    find('#attach').disabled = mail.active || preparing || !!pending
    input.readOnly = mail.busy || !!pending
  }
  function discard() {
    revision++
    reference = null
    preparing = false
    image.removeAttribute('src')
    draft.hidden = true
    refresh()
  }
  function reset() {
    mail.reset()
    cursor(null)
    self = undefined
    pending = null
    input.value = ''
    muted.clear()
    reported.clear()
    messages.clear()
    photos.reset()
    restore.hidden = true
    if (confirm.open) confirm.close()
    feed.replaceChildren()
    latest.hidden = true
    find('#name').textContent = ''
    discard()
    warn('', true)
    if (zoom.open) zoom.close()
  }
  async function attach(file, pasted = false) {
    if (mail.active) return warn('질문에는 사진을 첨부할 수 없어요.')
    if (!file || pending) return
    discard()
    const ticket = ++revision
    preparing = true
    refresh()
    try {
      if (pasted) {
        const match = await photos.match(file)
        if (ticket !== revision) return
        if (match) return reuse(match)
      }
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
  input.oninput = event => {
    if (!event.isComposing) mail.parse()
    refresh()
  }
  input.oncompositionend = mail.parse
  input.onkeydown = event => {
    if (event.isComposing && event.key === 'Enter') event.preventDefault()
  }
  find('#compose').onsubmit = event => {
    event.preventDefault()
    if (find('#send').disabled) return
    if (mail.parse()) return
    if (mail.active) return mail.send(input.value.trim())
    const message = { type: 'chat', text: input.value.trim() }
    if (reference) message.mediaId = reference
    else if (!draft.hidden) message.image = image.src
    if (send(message)) {
      pending = message
      refresh()
    }
    input.focus()
  }

  return {
    reset, warn, bottom, mail,
    connection(text, connected = false) {
      online = connected
      if (!online) pending = null
      earlier.disabled = !online || loading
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
      messages.clear()
      data.messages.forEach(message => messages.set(message.id, message))
      cursor(data.next)
      if (zoom.open && !messages.has(zoom.dataset.id)) zoom.close()
      if (confirm.open && !messages.has(confirm.dataset.id)) confirm.close()
      readSafety()
      checkReference()
      redraw()
    },
    authorize() {
      host = true
      find('#name').textContent = self.name + ' · 방장'
      feed.querySelectorAll('.delete').forEach(button => { button.hidden = false })
    },
    receive(data) {
      if (data.type === 'delete' || data.type === 'reported') {
        if (zoom.open && zoom.dataset.id === data.id) zoom.close()
        if (confirm.open && confirm.dataset.id === data.id) confirm.close()
        if (data.type === 'reported') {
          if (messages.has(data.id)) reported.add(data.id)
          remember()
          warn('메시지를 신고하고 이 화면에서 숨겼어요.')
        } else {
          messages.delete(data.id)
          if (reported.delete(data.id)) remember()
        }
        document.getElementById('msg-' + data.id)?.remove()
        checkReference()
      }
      if (data.type === 'history' && loading && data.before === before) {
        const anchor = feed.firstElementChild
        const y = anchor?.getBoundingClientRect().top
        const fragment = document.createDocumentFragment()
        const current = [...messages]
        messages.clear()
        for (const item of data.messages) {
          messages.set(item.id, item)
          append(item, fragment)
        }
        for (const [id, message] of current) messages.set(id, message)
        feed.prepend(fragment)
        cursor(data.next)
        if (anchor) thread.scrollTop += anchor.getBoundingClientRect().top - y
      }
      if (data.type === 'error') {
        if (loading) cursor(before)
        pending = null
        warn(data.message)
        refresh()
      }
      if (data.type === 'chat') {
        if (data.message.author.id === self.id && pending && pending.text === data.message.text && !!(pending.image || pending.mediaId) === data.message.image) {
          pending = null
          input.value = ''
          discard()
        }
        messages.set(data.message.id, data.message)
        append(data.message)
      }
    },
  }
}
