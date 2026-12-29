export const MAX_BYTES = 1024 ** 2
export const MAX_SIDE = 1280
const invalid = '이미지를 읽을 수 없어요. 다른 파일을 선택해 주세요.'
const animated = '움직이는 이미지는 GIF만 지원해요.'

function check(condition, message = invalid) {
  if (!condition) throw new Error(message)
}

function tag(view, offset) {
  return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1),
    view.getUint8(offset + 2), view.getUint8(offset + 3))
}

function png(view) {
  check(view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a)
  check(view.getUint32(8) === 13 && tag(view, 12) === 'IHDR')
  let data = false
  for (let pos = 33; pos < view.byteLength;) {
    const size = view.getUint32(pos)
    const type = tag(view, pos + 4)
    pos += size + 12
    check(!['acTL', 'fcTL', 'fdAT'].includes(type), animated)
    check(type !== 'IHDR')
    if (type === 'IDAT' && size) data = true
    if (type === 'IEND') {
      check(!size && data && pos === view.byteLength)
      return [view.getUint32(16), view.getUint32(20)]
    }
  }
  throw new Error(invalid)
}

function jpeg(view) {
  check(view.getUint16(0) === 0xffd8 && view.getUint16(view.byteLength - 2) === 0xffd9)
  let dimensions
  let pos = 2
  while (pos < view.byteLength - 2) {
    check(view.getUint8(pos++) === 255)
    while (view.getUint8(pos) === 255) pos++
    const marker = view.getUint8(pos++)
    const size = view.getUint16(pos)
    check(size >= 2 && pos + size < view.byteLength - 2)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xcc) {
      check(!dimensions && marker <= 0xc2 && size >= 11 && size === 8 + 3 * view.getUint8(pos + 7))
      dimensions = [view.getUint16(pos + 5), view.getUint16(pos + 3)]
    }
    if (marker === 0xda) {
      check(dimensions && size >= 8 && size === 6 + 2 * view.getUint8(pos + 2))
      return dimensions
    }
    pos += size
  }
  throw new Error(invalid)
}

function webp(view) {
  check(tag(view, 0) === 'RIFF' && tag(view, 8) === 'WEBP' && view.getUint32(4, true) + 8 === view.byteLength)
  let dimensions, canvas
  for (let pos = 12; pos < view.byteLength;) {
    const type = tag(view, pos)
    const size = view.getUint32(pos + 4, true)
    pos += 8
    check(pos + size + (size & 1) <= view.byteLength)
    check(type !== 'ANIM' && type !== 'ANMF', animated)
    if (type === 'VP8X') {
      check(pos === 20 && size === 10)
      check(!(view.getUint8(pos) & 2), animated)
      // VP8X stores each dimension minus one as a 24-bit little-endian integer.
      canvas = [(view.getUint32(pos + 3, true) >>> 8) + 1, (view.getUint32(pos + 6, true) >>> 8) + 1]
    } else if (type === 'VP8 ') {
      check(!dimensions && size > 10 && (view.getUint32(pos + 2) & 0xffffff) === 0x9d012a)
      dimensions = [view.getUint16(pos + 6, true) & 0x3fff, view.getUint16(pos + 8, true) & 0x3fff]
    } else if (type === 'VP8L') {
      check(!dimensions && size > 5 && view.getUint8(pos) === 0x2f)
      const bits = view.getUint32(pos + 1, true)
      dimensions = [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]
    }
    pos += size + (size & 1)
  }
  check(dimensions && (!canvas || canvas.every((n, i) => n === dimensions[i])))
  return dimensions
}

function gif(view) {
  check(tag(view, 0) === 'GIF8' && [0x3761, 0x3961].includes(view.getUint16(4)))
  const width = view.getUint16(6, true)
  const height = view.getUint16(8, true)
  const paletteSize = flags => (flags & 128) ? 6 << (flags & 7) : 0
  const globalPalette = paletteSize(view.getUint8(10))
  let pos = 13 + globalPalette
  let frames = 0
  while (pos < view.byteLength) {
    const block = view.getUint8(pos++)
    if (block === 0x3b) {
      check(frames && pos === view.byteLength)
      return [width, height]
    }
    if (block === 0x2c) {
      const w = view.getUint16(pos + 4, true)
      const h = view.getUint16(pos + 6, true)
      check(w && h && w + view.getUint16(pos, true) <= width && h + view.getUint16(pos + 2, true) <= height)
      check(++frames <= 120 && width * height * frames <= 40_000_000, '더 작거나 짧은 GIF를 선택해 주세요.')
      const localPalette = paletteSize(view.getUint8(pos + 8))
      check(globalPalette || localPalette)
      pos += 9 + localPalette
      const codeSize = view.getUint8(pos++)
      check(codeSize >= 2 && codeSize <= 8 && view.getUint8(pos) > 0)
    } else {
      check(block === 0x21 && [0x01, 0xf9, 0xfe, 0xff].includes(view.getUint8(pos++)))
    }
    // Image data and extensions both end in a zero-length sub-block.
    while (view.getUint8(pos)) pos += view.getUint8(pos) + 1
    pos++
  }
  throw new Error(invalid)
}

const readers = { 'image/png': png, 'image/jpeg': jpeg, 'image/webp': webp, 'image/gif': gif }

// Inspect the container before decoding on the client and before storing on the worker.
export function inspectImage(bytes, mime, source = false) {
  check(Object.hasOwn(readers, mime), 'JPG, PNG, WebP, GIF 이미지만 지원해요.')
  const limit = source && mime !== 'image/gif' ? 16384 : MAX_SIDE
  try {
    const [width, height] = readers[mime](new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    check(width && height)
    check(width <= limit && height <= limit && width * height <= 40_000_000, '해상도가 더 낮은 이미지를 선택해 주세요.')
  } catch (error) {
    if (error instanceof RangeError) throw new Error(invalid)
    throw error
  }
}

export function parseAttachment(dataUrl) {
  check(typeof dataUrl === 'string' && dataUrl.length <= Math.ceil(MAX_BYTES / 3) * 4 + 23)
  const header = /^data:(image\/(?:png|jpeg|webp|gif));base64,/.exec(dataUrl)
  check(header)
  const payload = dataUrl.slice(header[0].length)
  let binary
  try {
    binary = atob(payload)
  } catch {
    throw new Error(invalid)
  }
  check(binary.length <= MAX_BYTES && btoa(binary) === payload)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  const mime = header[1]
  inspectImage(bytes, mime)
  return { bytes, mime }
}
