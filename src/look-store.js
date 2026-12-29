import { validateLook } from './look-format.js'

// The sole persisted object is the validated appearance. No room/session state belongs here.
let opening
function database() {
  return opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('years-counting-looks', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('looks')
    request.onerror = request.onblocked = () => reject(new Error('브라우저 저장소를 열 수 없어요.'))
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => {
        db.close()
        opening = null
      }
      resolve(db)
    }
  })
}

export async function localLook(value) {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('looks', value ? 'readwrite' : 'readonly')
    const store = tx.objectStore('looks')
    const request = value ? store.put(value, 'current') : store.get('current')
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error)
  })
}

export function downloadLook(value) {
  const bytes = JSON.stringify(validateLook(value))
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/json' }))
  link.download = 'countdown-' + new Date().toISOString().slice(0, 10) + '.nylook.json'
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

// Validate decoding before replacing a working design; container checks alone are not sufficient.
export async function decodeLook(value) {
  const images = new Set([value.logo, value.background, ...value.stickers.map(s => s.src)])
  for (const src of images) {
    if (!src?.startsWith('data:')) continue
    const image = new Image()
    image.src = src
    try { await image.decode() }
    catch { throw new Error('이미지를 열 수 없어요. 다른 파일을 골라 주세요.') }
  }
  if (value.customFont) {
    const raw = atob(value.customFont.split(',')[1])
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    try { return await new FontFace('MyCountdown', bytes).load() }
    catch { throw new Error('이 브라우저에서 읽을 수 없는 글꼴이에요.') }
  }
  return null
}
