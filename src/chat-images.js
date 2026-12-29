import { inspectImage, MAX_BYTES } from '../worker/media.js'

const dragType = 'application/x-countdown-chat-image'
const find = selector => document.querySelector(selector)
const fingerprints = new WeakMap()

function button(name, label) {
  const node = document.createElement('button')
  node.type = 'button'
  node.className = name
  node.textContent = label
  return node
}

function pixels(image) {
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth || image.width
  canvas.height = image.naturalHeight || image.height
  canvas.getContext('2d').drawImage(image, 0, 0)
  return canvas
}

// Native “copy image” converts WEBP or GIF to PNG. Compare pixels, not file
// encodings. Never post this digest, a room link or the clipboard to a lookup API.
async function fingerprint(image) {
  const canvas = pixels(image)
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return String.fromCharCode(...new Uint8Array(hash))
}

export function setupChatImages({ source, reuse, attach, warn }) {
  const chat = find('#chat')
  const input = find('#message')
  const zoom = find('#zoom')
  const large = zoom.querySelector('img')
  const actions = document.createElement('div')
  const note = document.createElement('div')
  actions.className = 'photo-actions'
  note.className = 'photo-status'
  note.setAttribute('role', 'status')
  const copy = button('photo-copy', '이미지 복사')
  const save = button('photo-save', '원본 저장')
  const use = button('photo-use', '채팅에 첨부')
  copy.title = 'GIF는 첫 장면만 복사돼요. 전체 파일은 원본 저장을 눌러 주세요.'
  actions.append(copy, save, use)
  zoom.append(actions, note)

  function visible() {
    return [...chat.querySelectorAll('.thumbnail img')]
  }

  // A PNG pasted from two different GIFs can be identical. Remember only a
  // successful explicit copy in this room, and confirm its pixels before reuse.
  let copied
  let revision = 0
  function forgetCopy() {
    copied = null
    revision++
  }
  document.addEventListener('copy', forgetCopy)
  document.addEventListener('cut', forgetCopy)

  async function match(file) {
    // Limit work to valid image types, known dimensions, and visible media.
    if (!file.size || file.size > MAX_BYTES * 16 || !visible().length) return
    let bitmap
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      inspectImage(bytes, file.type)
      bitmap = await createImageBitmap(file)
      const candidates = visible().filter(img => img.naturalWidth === bitmap.width && img.naturalHeight === bitmap.height)
      if (!candidates.length) return
      const hash = await fingerprint(bitmap)
      if (file.type === 'image/png' && copied?.hash === hash &&
          copied.width === bitmap.width && copied.height === bitmap.height) {
        const known = candidates.find(photo => photo.isConnected && source(photo.dataset.id)?.mediaId === copied.mediaId)
        if (known) return source(known.dataset.id)
      }
      let unique
      for (const photo of candidates) {
        const item = source(photo.dataset.id)
        // An external still frame does not authorize attaching the whole animation.
        // Old chat records have no MIME hint. Reuse them by explicit copy/drag only.
        if (!item?.mime || (file.type === 'image/gif') !== (item.mime === 'image/gif')) continue
        if (!fingerprints.has(photo)) fingerprints.set(photo, fingerprint(photo))
        if (hash !== await fingerprints.get(photo) || !photo.isConnected) continue
        if (file.type === 'image/gif') {
          // Two separate animations can share the same first frame.
          const response = await fetch(item.url, { mode: 'same-origin', redirect: 'error' })
          if (!response.ok) continue
          const original = new Uint8Array(await response.arrayBuffer())
          if (bytes.length !== original.length || !bytes.every((byte, i) => byte === original[i])) continue
        }
        const candidate = source(photo.dataset.id)
        if (!candidate) continue
        if (unique && unique.mediaId !== candidate.mediaId) return
        unique = candidate
      }
      if (unique) return source(unique.id)
    } catch { /* Use the existing attachment validation and error messages. */ }
    finally { bitmap?.close() }
  }

  input.onpaste = event => {
    const { files } = event.clipboardData
    const pasted = event.clipboardData.getData('text/plain').trim()
    // Compare the full string with a URL reconstructed from current room data.
    const known = pasted && visible().find(photo => photo.src === pasted)
    if (!known && !files.length) return
    event.preventDefault()
    if (known && !files.length) reuse(source(known.dataset.id))
    else attach(files[0], true)
  }

  // Do not let the browser put text/uri-list, HTML, or a private room link
  // into the chat draft. Internal drops prove their origin with live drag state.
  let dragging
  const clearDrag = () => {
    dragging = null
    chat.classList.remove('dragging-photo')
  }
  window.addEventListener('dragend', clearDrag)
  window.addEventListener('blur', clearDrag)
  window.addEventListener('pagehide', clearDrag)
  document.addEventListener('dragover', event => {
    if (!dragging && !chat.contains(event.target)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = chat.contains(event.target) ? 'copy' : 'none'
  })
  document.addEventListener('drop', event => {
    if (!dragging && !chat.contains(event.target)) return
    event.preventDefault()
    const id = dragging
    clearDrag()
    if (!chat.contains(event.target)) return
    const transfer = event.dataTransfer
    if (id || transfer.types.includes(dragType)) {
      if (id && transfer.getData(dragType) === id) reuse(source(id))
      return
    }
    if (transfer.files.length) attach(transfer.files[0], true)
  })

  function bind(thumb, photo, id) {
    photo.dataset.id = id
    thumb.draggable = true
    photo.draggable = false
    thumb.ondragstart = event => {
      if (!source(id)) return event.preventDefault()
      dragging = id
      chat.classList.add('dragging-photo')
      event.dataTransfer.clearData()
      event.dataTransfer.setData(dragType, id)
      event.dataTransfer.effectAllowed = 'copy'
      event.dataTransfer.setDragImage(document.createElement('canvas'), 0, 0)
    }
    thumb.ondragend = clearDrag
    thumb.onclick = () => {
      note.textContent = ''
      zoom.style.setProperty('--image-width', Math.max(420, photo.naturalWidth) + 'px')
      zoom.style.setProperty('--image-ratio', photo.naturalWidth / (photo.naturalHeight || 1) || 1)
      large.src = photo.src
      zoom.dataset.id = id
      thumb.focus({ preventScroll: true })
      zoom.showModal()
    }
  }

  copy.onclick = async () => {
    const id = zoom.dataset.id
    const item = source(id)
    forgetCopy()
    const ticket = revision
    try {
      if (!item || !navigator.clipboard?.write || !window.ClipboardItem || !large.naturalWidth) throw new Error()
      const canvas = pixels(large)
      const png = new Promise((resolve, reject) => canvas.toBlob(
        blob => blob ? resolve(blob) : reject(new Error()), 'image/png'))
      const [, hash] = await Promise.all([
        navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]), fingerprint(canvas),
      ])
      if (ticket !== revision) return
      copied = { mediaId: item.mediaId, hash, width: canvas.width, height: canvas.height }
      if (zoom.dataset.id === id) note.textContent = '이미지를 복사했어요. GIF는 첫 장면을 복사해요.'
    } catch {
      if (zoom.dataset.id === id) note.textContent = '복사가 차단됐어요. 원본 저장을 눌러 주세요.'
    }
  }

  save.onclick = async () => {
    const item = source(zoom.dataset.id)
    if (!item) return
    try {
      const response = await fetch(item.url, { cache: 'no-store', mode: 'same-origin', redirect: 'error' })
      if (!response.ok) throw new Error()
      const file = await response.blob()
      if (!/^image\/(gif|png|webp|jpeg)$/.test(file.type)) throw new Error()
      if (!zoom.open || zoom.dataset.id !== item.id || !source(item.id)) return
      const link = document.createElement('a')
      link.href = URL.createObjectURL(file)
      link.download = '새해채팅-' + item.mediaId.slice(0, 8) + '.' + file.type.slice(6)
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    } catch {
      if (zoom.dataset.id === item.id) note.textContent = '원본을 불러올 수 없어요.'
    }
  }

  use.onclick = () => {
    const item = source(zoom.dataset.id)
    zoom.close()
    reuse(item)
  }
  large.onerror = () => {
    if (zoom.open) {
      zoom.close()
      warn('이미지를 불러올 수 없어요.')
    }
  }
  zoom.onclose = () => {
    if (!zoom.open) large.removeAttribute('src')
  }
  return {
    bind, match,
    reset() {
      clearDrag()
      forgetCopy()
    },
  }
}
