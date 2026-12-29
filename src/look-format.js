// rhee.countdown.look v1. The public format is described in /looks/v1.schema.json.
import { validateTuning } from './look-tuning.js'
import { inspectImage } from '../worker/media.js'

const MiB = 1024 ** 2
export const MAX_FILE_BYTES = 32 * MiB
const fileLimit = '설정 파일은 32MiB까지 저장할 수 있어요.'
const invalid = '꾸미기 설정 형식이 올바르지 않아요.'
const badImage = 'JPG, PNG, WebP, GIF 이미지 파일을 선택해 주세요.'
const badFont = 'TTF, OTF, WOFF, WOFF2 글꼴 파일을 선택해 주세요.'
const names = ['bow', 'spark', 'heart', 'clover', 'cherry', 'crown', 'planet', 'flower', 'tape', 'cake', 'butterfly', 'frog']

export function defaultLook() {
  return {
    format: 'rhee.countdown.look', version: 1,
    title: '', brand: '새해 카운트다운', greeting: '새해 복 많이 받으세요!',
    font: 'default', customFont: null, logo: null, background: null,
    colors: { sky: '#03040a', card: '#181d2c', accent: '#225ff6', text: '#fbfcff' },
    effects: 'fireworks', stickers: [],
  }
}

function check(condition, message = invalid) {
  if (!condition) throw new Error(message)
}

function checkSize(text) {
  check(typeof text === 'string')
  // Small strings always fit, even if every UTF-16 code unit needs three bytes.
  check(text.length <= MAX_FILE_BYTES &&
    (text.length * 3 <= MAX_FILE_BYTES || new TextEncoder().encode(text).byteLength <= MAX_FILE_BYTES), fileLimit)
}

function fields(value, keys) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)))
}

function label(value, limit) {
  check(typeof value === 'string' && value.length <= limit * 2 && [...value].length <= limit &&
    !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(value),
    '문구는 줄바꿈 없이 ' + limit + '자까지 입력해 주세요.')
}

function range(value, min, max) {
  check(Number.isFinite(value) && value >= min && value <= max, '스티커 위치나 크기, 각도를 확인해 주세요.')
}

function assetLimit(kind) {
  check(kind === 'image' || kind === 'font')
  return kind === 'image' ? 5 * MiB : 12 * MiB
}

// Inspect the container before the browser's FontFace decoder sees it. Desktop
// browsers often give local fonts a blank or generic application/* MIME type.
function fontType(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const signature = view.getUint32(0)
  const woff = signature === 0x774f4646
  const woff2 = signature === 0x774f4632
  const flavor = woff || woff2 ? view.getUint32(4) : signature
  check([0x00010000, 0x4f54544f, 0x74727565].includes(flavor), badFont)
  const count = view.getUint16(woff || woff2 ? 12 : 4)
  check(count > 0 && count <= 4095, badFont)
  if (woff || woff2) {
    check(bytes.length > 48 && view.getUint32(8) === bytes.length &&
      view.getUint16(14) === 0 && view.getUint32(16) <= 64 * MiB, badFont)
    if (woff2) {
      const compressed = view.getUint32(20)
      check(compressed > 0 && 48 + count + compressed <= bytes.length, badFont)
      return 'font/woff2'
    }
  }
  const start = woff ? 44 : 12
  const stride = woff ? 20 : 16
  const end = start + stride * count
  check(end < bytes.length, badFont)
  for (let position = start; position < end; position += stride) {
    const offset = view.getUint32(position + (woff ? 4 : 8))
    const length = view.getUint32(position + (woff ? 8 : 12))
    check(offset >= end && offset + length <= bytes.length, badFont)
  }
  if (woff) return 'font/woff'
  return flavor === 0x4f54544f ? 'font/otf' : 'font/ttf'
}

function inspect(bytes, kind) {
  check(bytes.length >= 16 && bytes.length <= assetLimit(kind), kind === 'image' ? badImage : badFont)
  if (kind === 'font') return fontType(bytes)
  const mime = { 0xff: 'image/jpeg', 0x89: 'image/png', 0x47: 'image/gif', 0x52: 'image/webp' }[bytes[0]]
  check(mime, badImage)
  inspectImage(bytes, mime, true)
  return mime
}

function encode(bytes) {
  if (bytes.toBase64) return bytes.toBase64()
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  return btoa(binary)
}

export async function readAsset(file, kind) {
  const limit = assetLimit(kind)
  check(file instanceof Blob && file.size, '빈 파일은 사용할 수 없어요.')
  check(file.size <= limit, kind === 'image' ? '이미지는 5MiB까지 넣을 수 있어요.' : '글꼴은 12MiB까지 넣을 수 있어요.')
  const buffer = await file.arrayBuffer().catch(() => { throw new Error('파일을 읽을 수 없어요.') })
  const bytes = new Uint8Array(buffer)
  const mime = inspect(bytes, kind)
  if (file.type.startsWith('image/') || file.type.startsWith('font/')) {
    check(file.type === mime, '파일 형식과 내용이 일치하지 않아요.')
  }
  return 'data:' + mime + ';base64,' + encode(bytes)
}

function checkAsset(src, kind) {
  const failure = kind === 'image' ? badImage : badFont
  const header = /^data:(image\/(?:png|jpeg|gif|webp)|font\/(?:ttf|otf|woff2?));base64,/.exec(src)
  check(header && header[1].startsWith(kind + '/'), failure)
  const payload = src.slice(header[0].length)
  check(payload.length <= 4 * Math.ceil(assetLimit(kind) / 3), failure)
  let binary
  try { binary = atob(payload) } catch { throw new Error(failure) }
  check(btoa(binary) === payload, failure)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  check(inspect(bytes, kind) === header[1], failure)
}

export function validateLook(input) {
  const defaults = defaultLook()
  const hasTuning = input != null && Object.hasOwn(input, 'tuning')
  fields(input, [...Object.keys(defaults), ...(hasTuning ? ['tuning'] : [])])
  check(input.format === defaults.format && input.version === defaults.version, '지원하지 않는 꾸미기 파일 버전이에요.')
  const { title, brand, greeting, font, customFont, logo, background, colors, effects, stickers } = input
  label(title, 80)
  label(brand, 28)
  label(greeting, 64)
  check(['default', 'serif', 'rounded', 'mono', 'custom'].includes(font))
  check(font !== 'custom' || customFont !== null, '내 글꼴 파일이 빠져 있어요.')
  check(['fireworks', 'stars', 'off'].includes(effects))
  const palette = {}
  fields(colors, Object.keys(defaults.colors))
  for (const key of Object.keys(defaults.colors)) {
    const color = colors[key]
    check(typeof color === 'string' && /^#[a-fA-F0-9]{6}$/.test(color), '색상은 #RRGGBB 형식으로 입력해 주세요.')
    palette[key] = color
  }

  // Limit repeated data before serializing. Validate each unique file once.
  let total = 0
  const seen = new Set()
  function asset(src, kind) {
    check(typeof src === 'string')
    total += src.length
    check(total <= MAX_FILE_BYTES, fileLimit)
    if (!seen.has(src)) checkAsset(src, kind)
    else check(src.startsWith('data:' + kind + '/'))
    seen.add(src)
  }
  if (customFont !== null) asset(customFont, 'font')
  if (logo !== null) asset(logo, 'image')
  if (background !== null) asset(background, 'image')
  check(Array.isArray(stickers) && stickers.length <= 32, '스티커는 32개까지 붙일 수 있어요.')
  const layers = []
  for (const item of stickers) {
    const lettering = item?.src === 'text'
    const opacity = item != null && Object.hasOwn(item, 'opacity')
    fields(item, ['src', 'x', 'y', 'size', 'angle', 'flip', ...(lettering ? ['text', 'color'] : []),
      ...(opacity ? ['opacity'] : [])])
    const { src, x, y, size, angle, flip } = item
    if (lettering) {
      label(item.text, 24)
      check(typeof item.color === 'string' && /^#[a-fA-F0-9]{6}$/.test(item.color))
    } else if (!names.includes(src)) asset(src, 'image')
    if (opacity) range(item.opacity, 5, 100)
    range(x, 0, 100)
    range(y, 0, 100)
    range(size, 3, 45)
    range(angle, -180, 180)
    check(typeof flip === 'boolean')
    layers.push({ src, x, y, size, angle, flip,
      ...(lettering ? { text: item.text, color: item.color } : {}), ...(opacity ? { opacity: item.opacity } : {}) })
  }
  // Rebuild from permitted fields only. Imported data never becomes HTML or CSS.
  const result = { ...defaults, title, brand, greeting, font, customFont, logo, background,
    colors: palette, effects, stickers: layers }
  if (hasTuning) result.tuning = validateTuning(input.tuning)
  if (total > MAX_FILE_BYTES - 65536) checkSize(JSON.stringify(result))
  return result
}

export function parseLook(text) {
  checkSize(text)
  let document
  try { document = JSON.parse(text.replace(/^\ufeff/, '')) }
  catch { throw new Error('설정 파일의 JSON을 읽을 수 없어요.') }
  return validateLook(document)
}
