import { DurableObject } from 'cloudflare:workers'
import { digest, fail, json, sameOrigin, subject, valid } from '../mesh/edge.js'
import { isAbusive } from './moderation.js'
import { network } from './network.js'
import { isId } from './room.js'

const path = '/api/rolling'
const seats = 12
const maxSheets = 4096
const colors = ['lemon', 'blush', 'sky', 'mint', 'lilac']
const paperNumber = n => Number.isInteger(n) && n > 0 && n <= maxSheets

function clean(value, max, lines) {
  if (typeof value !== 'string') return null
  const text = value.normalize('NFC').replace(/\r\n?/g, '\n').trim()
  if (text.length > max || text.split('\n').length > lines || !/[^\p{Z}\p{C}\p{M}\s]/u.test(text) ||
    /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]|<\/?[a-z][^>]*>/iu.test(text) ||
    isAbusive(text)) return null
  return text
}

// Limit the actual body as well as Content-Length. The client never supplies ownership.
async function readNote(request) {
  if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type') || '')) return fail(415)
  if (Number(request.headers.get('Content-Length')) > 4096) return fail(413)
  if (!request.body) return fail(400)
  const bytes = new Uint8Array(4096)
  let n = 0
  try {
    for await (const chunk of request.body) {
      if (n + chunk.byteLength > bytes.length) return fail(413)
      bytes.set(chunk, n)
      n += chunk.byteLength
    }
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, n)))
    if (!data || Object.keys(data).sort().join(',') !== 'color,from,key,seat,sheet,text') return fail(400)
    const { key, color, sheet, seat } = data
    const text = clean(data.text, 160, 6), from = clean(data.from, 14, 1)
    if (!isId(key) || !colors.includes(color) || !text || !from || !paperNumber(sheet) ||
        !Number.isInteger(seat) || seat < 0 || seat >= seats) return fail(400)
    return { key, color, sheet, seat, text, from }
  } catch { return fail(400) }
}

export async function rollingRequest(request, env, ctx) {
  const { pathname, origin, search, searchParams } = new URL(request.url)
  const { method, headers } = request
  const board = () => ctx.exports.RollingBoard.getByName('new-year-2027')
  try {
    if (pathname === path + '/live' && method === 'GET') {
      if (headers.get('Origin') !== origin.replace(/^ws/, 'http') || search) return fail(403)
      if (headers.get('Upgrade')?.toLowerCase() !== 'websocket') return fail(426)
      const upgrade = new Request(request.url, { headers: {
        Upgrade: 'websocket', 'X-Reader': await digest('rolling/socket/' + network(request)),
      } })
      return await board().fetch(upgrade)
    }
    if (!sameOrigin(request)) return fail(403)
    if (method === 'GET' && pathname === path) {
      const sheet = searchParams.has('sheet') ? Number(searchParams.get('sheet')) : null
      if (search && (!paperNumber(sheet) || search !== '?sheet=' + sheet)) return fail(400)
      return await board().readSheet(sheet)
    }
    if (search) return fail(400)
    const match = /^\/api\/rolling\/([^/]+)(\/report)?$/.exec(pathname)
    const mine = pathname === path + '/mine'
    if (pathname !== path && !mine && !isId(match?.[1])) return fail(404)
    const verb = pathname === path ? 'write' : mine ? 'mine' : match[2] ? 'report' : 'remove'
    if (method !== { write: 'POST', mine: 'GET', report: 'POST', remove: 'DELETE' }[verb]) return fail(405)
    const revision = headers.get('X-Mesh-Revision')
    if (!valid(revision)) return fail(401)
    const id = await subject(request, env, revision)
    if (!valid(id)) return fail(401)
    const actor = await digest('rolling/2027/' + id)
    if (mine) return await board().myNotes(actor)
    const data = verb === 'write' ? await readNote(request) : match[1]
    if (data instanceof Response) return data
    return await board().change(verb, actor, data)
  } catch { return fail(503) }
}

export class RollingBoard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY, owner TEXT, nonce TEXT, sheet INTEGER, seat INTEGER, body TEXT,
        author TEXT, color TEXT, created INTEGER, hidden INTEGER DEFAULT 0, UNIQUE(owner, nonce)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS note_place ON notes(sheet,seat) WHERE hidden=0;
      CREATE TABLE IF NOT EXISTS reports (
        id TEXT REFERENCES notes(id) ON DELETE CASCADE, reporter TEXT, PRIMARY KEY(id, reporter)
      );
      CREATE TABLE IF NOT EXISTS limits (
        actor TEXT PRIMARY KEY, until INTEGER, writes INTEGER, reports INTEGER
      );
      CREATE INDEX IF NOT EXISTS next_limit ON limits(until);
    `)
  }

  #last() {
    const last = this.sql.exec('SELECT MAX(sheet) AS n FROM notes WHERE hidden=0').one().n || 1
    const filled = this.sql.exec('SELECT COUNT(*) AS n FROM notes WHERE sheet=? AND hidden=0', last).one().n
    return Math.min(maxSheets, filled === seats ? last + 1 : last)
  }

  readSheet(requested) {
    const last = this.#last()
    const sheet = requested && requested <= last ? requested : last
    const notes = this.sql.exec(`SELECT id, seat, body AS text, author AS 'from', color, created
      FROM notes WHERE sheet=? AND hidden=0 ORDER BY seat`, sheet).toArray()
    return json({ sheet, last, notes })
  }

  myNotes(actor) {
    return json({ notes: this.sql.exec(`SELECT id, sheet, seat, body AS text, author AS 'from', color,
      created, hidden FROM notes WHERE owner=? ORDER BY created DESC`, actor).toArray() })
  }

  #allow(actor, verb) {
    const now = Date.now()
    this.sql.exec('DELETE FROM limits WHERE until<=?', now)
    const budget = this.sql.exec('SELECT * FROM limits WHERE actor=?', actor).toArray()[0]
      ?? { until: now + 600000, writes: 0, reports: 0 }
    if (verb === 'write' ? ++budget.writes > 6 : ++budget.reports > 12) return false
    this.sql.exec('INSERT OR REPLACE INTO limits VALUES (?,?,?,?)', actor, budget.until, budget.writes, budget.reports)
    return true
  }

  change(verb, actor, data) {
    let changed = false
    const result = this.ctx.storage.transactionSync(() => {
      if (verb === 'write') {
        const { key, sheet, seat, text, from, color } = data
        const prior = this.sql.exec('SELECT id FROM notes WHERE owner=? AND nonce=?', actor, key).toArray()[0]
        if (prior) return json({ id: prior.id })
        if (sheet > this.#last() ||
          this.sql.exec('SELECT id FROM notes WHERE sheet=? AND seat=? AND hidden=0', sheet, seat).toArray().length) return fail(409)
        if (this.sql.exec('SELECT COUNT(*) AS n FROM notes WHERE owner=?', actor).one().n >= 12 || !this.#allow(actor, verb)) return fail(429)
        const id = crypto.randomUUID()
        this.sql.exec('INSERT INTO notes VALUES (?,?,?,?,?,?,?,?,?,0)', id, actor, key, sheet, seat, text, from, color, Date.now())
        changed = true
        return json({ id }, 201)
      }
      const note = this.sql.exec('SELECT owner, hidden FROM notes WHERE id=?', data).toArray()[0]
      if (!note) return fail(404)
      if (verb === 'remove') {
        if (note.owner !== actor) return fail(404)
        this.sql.exec('DELETE FROM reports WHERE id=?', data)
        this.sql.exec('DELETE FROM notes WHERE id=?', data)
        changed = !note.hidden
      } else if (verb === 'report' && note.owner !== actor && !note.hidden) {
        if (!this.#allow(actor, verb)) return fail(429)
        this.sql.exec('INSERT OR IGNORE INTO reports VALUES (?,?)', data, actor)
        if (this.sql.exec('SELECT COUNT(*) AS n FROM reports WHERE id=?', data).one().n >= 3) {
          this.sql.exec('UPDATE notes SET hidden=1 WHERE id=?', data)
          changed = true
        }
      } else return fail(404)
      return json({ ok: true })
    })
    // Never broadcast user data, content, session state or secret keys.
    if (changed) {
      for (const ws of this.ctx.getWebSockets()) {
        try { ws.send('refresh') } catch { /* socket already closed */ }
      }
    }
    return result
  }

  fetch(request) {
    const reader = request.headers.get('X-Reader')
    if (!valid(reader)) return fail(403)
    if (this.ctx.getWebSockets(reader).length >= 6 || this.ctx.getWebSockets().length >= 512) return fail(429)
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server, [reader])
    return new Response(null, { status: 101, webSocket: client })
  }

  webSocketMessage(socket) { socket.close(1008, 'Read only') }
  webSocketClose(socket) { socket.close() }
}
