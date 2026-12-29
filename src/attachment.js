import { inspectImage, MAX_BYTES, MAX_SIDE } from '../worker/media.js'

const unreadable = '이미지를 읽을 수 없어요. 다른 파일을 선택해 주세요.'

function dataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error(unreadable))
    reader.readAsDataURL(blob)
  })
}

export async function prepareAttachment(file) {
  if (!(file instanceof Blob) || !file.size) throw new Error(unreadable)
  const gif = file.type === 'image/gif'
  if (gif && file.size > MAX_BYTES) throw new Error('GIF는 1MB 이하만 보낼 수 있어요.')
  if (file.size > 16 * MAX_BYTES) throw new Error('사진은 16MB 이하만 선택해 주세요.')

  const buffer = await file.arrayBuffer().catch(() => { throw new Error(unreadable) })
  inspectImage(new Uint8Array(buffer), file.type, true)
  let image
  try {
    image = await createImageBitmap(file)
    if (gif) return dataUrl(file)
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    // Requesting WebP can yield a much larger PNG on browsers without a WebP encoder.
    for (const side of [MAX_SIDE, 960, 640, 448]) {
      const scale = Math.min(1, side / Math.max(image.width, image.height))
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.84))
      if (blob?.size && blob.size <= MAX_BYTES) return dataUrl(blob)
    }
  } catch {
    throw new Error(unreadable)
  } finally {
    image?.close()
  }
  throw new Error('이미지를 압축할 수 없어요. 다른 사진을 선택해 주세요.')
}
