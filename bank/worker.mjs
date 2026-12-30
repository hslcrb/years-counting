// No browser request, URL or storage path enters the RPC. SIZES and the
// numeric parts are generated together from a single deployment snapshot.
import { WorkerEntrypoint } from 'cloudflare:workers'

const partBytes = 1024 * 1024
const count = 71
const validIndex = n => n === null || (Number.isSafeInteger(n) && n >= 0)

function interval(range, size) {
  if (!range) return { start: 0, end: size - 1 }
  const start = range.start ?? Math.max(0, size - range.end)
  const end = range.start === null || range.end === null ? size - 1 : Math.min(range.end, size - 1)
  return start > end ? null : { start, end }
}

async function openPart(assets, id, part, size, start, end) {
  const offset = part * partBytes
  const expected = Math.min(partBytes, size - offset)
  const source = await assets.fetch(new Request(
    'https://assets.internal/' + id + '/' + part + '.bin',
    { headers: { 'Accept-Encoding': 'identity' }, redirect: 'manual' }
  ))
  const length = source.headers.get('content-length')
  const encoding = source.headers.get('content-encoding')
  if (source.status !== 200 || !source.body || source.redirected ||
      (encoding && encoding !== 'identity') || (length !== null && Number(length) !== expected)) {
    if (source.body) await source.body.cancel().catch(() => {})
    return { status: source.status === 404 ? 404 : 503 }
  }
  const from = Math.max(0, start - offset)
  const until = Math.min(expected, end - offset + 1)
  // Interior parts never cross into JS as individual packets. At most the
  // two boundary parts need slicing, each bounded to 1 MiB at packaging.
  if (from === 0 && until === expected) return { body: source.body }
  const bytes = await source.arrayBuffer()
  if (bytes.byteLength !== expected) return { status: 503 }
  return { body: new Response(new Uint8Array(bytes, from, until - from)).body }
}

async function pipeParts(firstBody, assets, id, size, start, end, first, last, writable) {
  try {
    let body = firstBody
    for (let part = first; part <= last; part++) {
      if (part !== first) {
        const next = await openPart(assets, id, part, size, start, end)
        if (!next.body) throw Error('Missing media part')
        body = next.body
      }
      // Await each native pipe to preserve ordering and consumer backpressure.
      await body.pipeTo(writable, { preventClose: part !== last })
    }
  } catch (error) {
    // A later missing part must fail the stream, never end a truncated 206
    // as if the declared byte count had been delivered.
    await writable.abort(error).catch(() => {})
  }
}

export class AudioBank extends WorkerEntrypoint {
  async captions(id) {
    if (!Number.isInteger(id) || id < 1 || id > count) return null
    const data = await this.env.ASSETS.fetch(new Request('https://assets.internal/' + id + '/text.json', {redirect:'manual'}))
    if (data.status !== 200 || data.redirected) return null
    const bytes = await data.arrayBuffer()
    return bytes.byteLength <= 96 * 1024 ? bytes : null
  }

  async read(id, range, head) {
    if (!Number.isInteger(id) || id < 1 || id > count || typeof head !== 'boolean' ||
        (range !== null && (!range || !validIndex(range.start) || !validIndex(range.end) ||
          (range.start === null && range.end === null)))) return { status: 400 }

    const sizes = this.env.SIZES
    if (!Array.isArray(sizes) || sizes.length !== count) return { status: 503 }
    const size = sizes[id - 1]
    if (!Number.isSafeInteger(size) || size < 1 || size > 25 * partBytes) return { status: 503 }
    const wanted = interval(range, size)
    if (!wanted) return { status: 416, size }
    const { start, end } = wanted
    const meta = { status: range ? 206 : 200, size, start, end }
    if (head) return meta

    const first = Math.floor(start / partBytes)
    const last = Math.floor(end / partBytes)
    const assets = this.env.ASSETS
    const initial = await openPart(assets, id, first, size, start, end)
    if (!initial.body) return initial
    if (first === last) return { ...meta, body: initial.body }
    const fixed = new FixedLengthStream(end - start + 1)
    this.ctx.waitUntil(pipeParts(initial.body, assets, id, size, start, end, first, last, fixed.writable))
    return { ...meta, body: fixed.readable }
  }
}

export default { fetch() { return new Response(null, { status: 404 }) } }
