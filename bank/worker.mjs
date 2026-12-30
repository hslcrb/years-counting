// Numeric IDs only. No request, browser headers or caller-provided URL cross
// this boundary. The default handler also blocks accidental HTTP exposure.
import { WorkerEntrypoint } from 'cloudflare:workers'

const maxBytes = 25 * 1024 * 1024
const validSize = size => Number.isSafeInteger(size) && size > 0 && size <= maxBytes
const validIndex = n => n === null || (Number.isSafeInteger(n) && n >= 0)

function interval(range, size) {
  if (!range) return { start: 0, end: size - 1 }
  const start = range.start ?? Math.max(0, size - range.end)
  const end = range.start === null || range.end === null ? size - 1 : Math.min(range.end, size - 1)
  return start > end ? null : { start, end }
}

async function discard(response) {
  if (response?.body) await response.body.cancel().catch(() => {})
}

// Some storage implementations omit Content-Length. Count once without
// retaining the file. A GET in this exceptional case reopens the asset.
async function count(body) {
  let size = 0
  for await (const chunk of body) {
    size += chunk.byteLength
    if (size > maxBytes) throw Error('Asset too large')
  }
  return size
}

// Read at most one chunk ahead. Cancel the upstream promptly after a tiny
// Safari probe, and propagate a client cancellation upstream.
function windowOf(body, start, end) {
  const reader = body.getReader()
  let offset = 0
  return new ReadableStream({
    async pull(controller) {
      while (offset <= end) {
        const { done, value } = await reader.read()
        if (done) throw Error('Truncated asset')
        const from = Math.max(0, start - offset)
        const to = Math.min(value.byteLength, end - offset + 1)
        offset += value.byteLength
        if (to <= from) continue
        controller.enqueue(value.subarray(from, to))
        if (offset > end) {
          controller.close()
          await reader.cancel().catch(() => {})
        }
        return
      }
    },
    cancel(reason) { return reader.cancel(reason) }
  })
}

export class AudioBank extends WorkerEntrypoint {
  async read(id, range, head) {
    if (!Number.isInteger(id) || id < 1 || id > 71 || typeof head !== 'boolean' ||
        (range !== null && (!range || !validIndex(range.start) || !validIndex(range.end) ||
          (range.start === null && range.end === null)))) return { status: 400 }

    const url = 'https://assets.internal/' + id + '.m4a'
    const get = partial => {
      const headers = { 'Accept-Encoding': 'identity' }
      if (partial) headers.Range = 'bytes=' + (partial.start ?? '') + '-' + (partial.end ?? '')
      return this.env.ASSETS.fetch(new Request(url, { headers, redirect: 'manual' }))
    }
    let source = await get(range)
    if (source.status === 404) {
      await discard(source)
      return { status: 404 }
    }
    if (range && source.status === 416) {
      // Resolve the actual length even when the origin omits Content-Range.
      await discard(source)
      source = await get(null)
    }
    const encoded = r => r.redirected ||
      (r.headers.has('content-encoding') && r.headers.get('content-encoding') !== 'identity')
    const reject = async () => { await discard(source); return { status: 503 } }
    if (!source.body || encoded(source)) return reject()
    const partial = source.status === 206
    if (source.status !== 200 && !(partial && range)) return reject()

    const contentRange = source.headers.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/)
    const length = source.headers.get('content-length')
    let counted = false
    let size
    if (partial) size = Number(contentRange?.[3])
    else if (length !== null) size = Number(length)
    else { size = await count(source.body); counted = true }
    if (!validSize(size)) return reject()

    const wanted = interval(range, size)
    if (!wanted) {
      await discard(source)
      return { status: 416, size }
    }
    const { start, end } = wanted
    if (partial && (Number(contentRange[1]) !== start || Number(contentRange[2]) !== end ||
        (length !== null && Number(length) !== end - start + 1))) return reject()
    const meta = { status: range ? 206 : 200, size, start, end }
    if (head) {
      await discard(source)
      return meta
    }
    if (counted) {
      source = await get(null)
      if (source.status !== 200 || !source.body || encoded(source) ||
          (source.headers.has('content-length') && Number(source.headers.get('content-length')) !== size)) return reject()
    }
    const body = partial || (start === 0 && end === size - 1) ? source.body : windowOf(source.body, start, end)
    return { ...meta, body }
  }
}

export default { fetch() { return new Response(null, { status: 404 }) } }
