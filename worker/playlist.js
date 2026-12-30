import { tracks } from './playlist-catalog.js'

const common = {
  'Cache-Control': 'private, no-store, no-transform',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow'
}
const accept = { 'Accept-Ranges': 'bytes' }
const empty = (status, extra) => new Response(null, { status, headers: { ...common, ...extra } })
const ids = new Set(tracks.map(track => track.id))
// The catalog may acquire private inventory fields. Only these public
// properties may reach a client. Do not return private media paths or source URLs.
const catalog = JSON.stringify({ tracks: tracks.map(({ id, title, artist, aliases, duration, cue, wave, art, artKind, album }) =>
  ({ id, title, artist, aliases, duration, cue, wave, art, artKind, album })) })

function sameApp(request, origin) {
  const headers = request.headers
  const from = headers.get('origin')
  const site = headers.get('sec-fetch-site')
  const dest = headers.get('sec-fetch-dest')
  const referer = headers.get('referer')
  if ((from !== null && from !== origin) || (site !== null && site !== 'same-origin') ||
      (dest !== null && !['audio', 'video', 'empty'].includes(dest))) return false
  if (referer !== null) {
    try { if (new URL(referer).origin !== origin) return false } catch { return false }
  }
  return true
}

// A suffix uses {start:null,end:N}. A missing end means through the last byte.
function parseRange(raw) {
  if (raw === null) return null
  const found = raw.length <= 48 && /^bytes=(\d{0,16})-(\d{0,16})$/i.exec(raw)
  if (!found || (!found[1] && !found[2])) return false
  const start = found[1] ? Number(found[1]) : null
  const end = found[2] ? Number(found[2]) : null
  if ((start !== null && !Number.isSafeInteger(start)) || (end !== null && !Number.isSafeInteger(end))) return false
  return { start, end }
}

export async function playlistRequest(request, env, ctx) {
  const url = new URL(request.url)
  if (!sameApp(request, url.origin)) return empty(403)
  if (url.search || url.hash) return empty(400)
  const head = request.method === 'HEAD'
  if (!head && request.method !== 'GET') return empty(405, { Allow: 'GET, HEAD' })
  const path = url.pathname
  if (path === '/api/playlist' || path === '/api/playlist/time') {
    const json = path === '/api/playlist' ? catalog : JSON.stringify({ nowMs: Date.now() })
    return new Response(head ? null : json, { headers: {
      ...common, 'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(new TextEncoder().encode(json).byteLength)
    } })
  }

  const caption = /^\/api\/playlist\/([1-9]\d?)\/captions$/.exec(path)
  if (caption) {
    const id = Number(caption[1])
    if (!ids.has(id)) return empty(404)
    try {
      const bytes = await env.MUSIC.captions(id)
      if (!bytes) return empty(404)
      return new Response(head ? null : bytes, { headers: {
        ...common, 'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(bytes.byteLength)
      } })
    } catch { return empty(503) }
  }
  const match = /^\/api\/playlist\/([1-9]\d?)$/.exec(path)
  const id = match && Number(match[1])
  if (!id || !ids.has(id)) return empty(404)
  const range = parseRange(request.headers.get('range'))
  if (range === false) return empty(416, accept)

  try {
    const result = await env.MUSIC.read(id, range, head)
    const { status, size, start, end, body } = result
    if (status === 404) return empty(404)
    if (!Number.isSafeInteger(size) || size < 1 || size > 25 * 1024 * 1024) return empty(503)
    if (range && status === 416) return empty(416, { ...accept, 'Content-Range': 'bytes */' + size })
    if (status !== (range ? 206 : 200) || !Number.isInteger(start) || !Number.isInteger(end) ||
        start < 0 || start > end || end >= size ||
        (!range && (start !== 0 || end !== size - 1)) || (!head && !(body instanceof ReadableStream))) return empty(503)
    const length = end - start + 1
    const headers = {
      ...common, ...accept, 'Content-Type': 'audio/mp4', 'Content-Length': String(length)
    }
    if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size
    if (head) return new Response(null, { status, headers })

    // Workers infer Content-Length from the body. RPC streams, especially
    // sliced ones, do not necessarily carry their original byte count.
    const fixed = new FixedLengthStream(length)
    ctx.waitUntil(body.pipeTo(fixed.writable).catch(() => {}))
    return new Response(fixed.readable, { status, headers })
  } catch {
    return empty(503)
  }
}
