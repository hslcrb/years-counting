import { DurableObject } from 'cloudflare:workers'
import { digest, fail, json, sameOrigin, subject, valid } from '../mesh/edge.js'
import { isAbusive } from './moderation.js'
import { network } from './network.js'
import { isId } from './room.js'
import { normalizeCode, PaperDirectory } from './paper-directory.js'

const path = '/api/rolling'
const seats = 12
const colors = ['lemon', 'blush', 'sky', 'mint', 'lilac']
const paperNumber = n => Number.isSafeInteger(n) && n > 0
const exact = (data, keys) => Object.keys(data).sort().join(',') === keys
function clean(value, singleLineMax) {
  if (typeof value !== 'string') return null
  const text = value.normalize('NFC').replace(/\r\n?/g, '\n').trim()
  if (singleLineMax && (text.length > singleLineMax || text.includes('\n'))) return null
  if (!/[^\p{Z}\p{C}\p{M}\s]/u.test(text) ||
    /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]|<\/?[a-z][^<>]{0,256}>/iu.test(text) ||
    isAbusive(text)) return null
  return text
}

// Validate the complete payload, even for chunked requests without Content-Length.
async function readJson(request, limit = 1024) {
  if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type') || '')) return fail(415)
  if (Number(request.headers.get('Content-Length')) > limit) return fail(413)
  if (!request.body) return fail(400)
  const bytes = new Uint8Array(limit)
  let n = 0
  try {
    for await (const chunk of request.body) {
      if (n + chunk.byteLength > limit) return fail(413)
      bytes.set(chunk, n)
      n += chunk.byteLength
    }
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, n)))
    return data && typeof data === 'object' && !Array.isArray(data) ? data : fail(400)
  } catch { return fail(400) }
}

function validInk(ink) {
  if (!Array.isArray(ink) || ink.length > 150) return false
  let points = 0
  for (const stroke of ink) {
    if (!Array.isArray(stroke) || stroke.length < 4 || stroke.length % 2 !== 0 ||
        stroke[0] > 4 || stroke[1] > 2 || stroke.some(x => !Number.isInteger(x) || x < 0 || x > 1000)) return false
    points += (stroke.length - 2) / 2
    if (points > 4000) return false
  }
  return true
}

async function readNote(request) {
  const data = await readJson(request, 96 * 1024)
  if (data instanceof Response) return data
  const { key, color, sheet, seat, font = 'ink', ink = [], ...rest } = data
  if (!exact(rest, 'from,text') || !['ink','sans','serif','round'].includes(font) || !validInk(ink)) return fail(400)
  const text = data.text === '' && ink.length ? '' : clean(data.text)
  const from = clean(data.from, 14)
  if (!isId(key) || !colors.includes(color) || text === null || !from || !paperNumber(sheet) ||
      !Number.isInteger(seat) || seat < 0 || seat >= seats) return fail(400)
  return { key, color, sheet, seat, text, from, font, ink }
}

function param(url, name) {
  if (!url.search) return null
  const value = Number(url.searchParams.get(name))
  return paperNumber(value) && url.search === '?' + name + '=' + value ? value : false
}

async function directoryRequest(req, url, index, actor, action, id) {
  const before = param(url, 'before')
  if (action === 'boards' && req.method === 'GET') {
    return before === false ? fail(400) : json(await index.directory('list', actor, before))
  }
  if (req.method !== 'POST') return fail(405)
  if (url.search) return fail(400)
  let result
  if (action === 'invite') {
    result = await index.directory('rotate', actor, id)
  } else {
    const data = await readJson(req)
    if (data instanceof Response) return data
    if (action === 'boards') {
      const title = clean(data.title, 40)
      if (!exact(data, 'key,title') || !title || !isId(data.key)) return fail(400)
      result = await index.directory('create', actor, {title, key:data.key})
    } else {
      const code = normalizeCode(data.code)
      if (!exact(data, 'code') || !code) return fail(400)
      result = await index.directory('join', actor, code)
    }
  }
  return result.error ? fail(result.error) : json(result)
}

export async function rollingRequest(request, env, ctx) {
  const url = new URL(request.url)
  const { method, headers } = request
  const root = ctx.exports.RollingBoard
  try {
    let tail = url.pathname.slice(path.length)
    const match = /^\/boards\/([^/]+)(.*)$/.exec(tail)
    const id = match?.[1]
    if (match && !isId(id)) return fail(404)
    if (id) tail = match[2]
    const live = tail === '/live' && method === 'GET'
    if (live) {
      if (headers.get('Origin') !== url.origin.replace(/^ws/, 'http') || url.search) return fail(403)
      if (headers.get('Upgrade')?.toLowerCase() !== 'websocket') return fail(426)
    } else if (!sameOrigin(request)) return fail(403)

    const revision = headers.get('X-Mesh-Revision')
    const isPublic = !id && (live || (tail === '' && method === 'GET' && !revision))
    let actor, info
    if (!isPublic) {
      if (!live && !valid(revision)) return fail(401)
      const identity = await subject(request, env, live ? undefined : revision)
      if (!valid(identity)) return fail(401)
      actor = await digest('rolling/2027/' + identity)
      if (id || tail === '/boards' || tail === '/join') {
        const index = root.getByName('rolling-directory-v1')
        if (!id || tail === '/invite') {
          return await directoryRequest(request, url, index, actor, tail.slice(1), id)
        }
        info = await index.directory('access', actor, id)
        if (!info) return fail(404)
      }
    }
    const board = root.getByName(id ? 'friends/' + id : 'new-year-2027')
    if (live) {
      const upgrade = new Request(request.url, { headers: {
        Upgrade: 'websocket', 'X-Reader': await digest('rolling/socket/' + network(request)),
      } })
      return await board.fetch(upgrade)
    }
    if (!tail && method === 'GET') {
      const sheet = param(url, 'sheet')
      return sheet === false ? fail(400) : await board.readSheet(sheet, actor, info)
    }
    if (tail === '/mine' && method === 'GET') {
      const before = param(url, 'before')
      return before === false ? fail(400) : await board.myNotes(actor, before)
    }
    if (url.search) return fail(400)
    const note = /^\/([^/]+)(\/report)?$/.exec(tail)
    if (tail && !isId(note?.[1])) return fail(404)
    const verb = !tail ? 'write' : note[2] ? 'report' : 'remove'
    if (method !== {write:'POST', report:'POST', remove:'DELETE'}[verb]) return fail(405)
    const data = verb === 'write' ? await readNote(request) : note[1]
    if (data instanceof Response) return data
    return await board.change(verb, actor, data)
  } catch { return fail(503) }
}

const selectNotes = `SELECT n.id, seat, body AS text, author AS 'from', color, created, font, ink`
const fromNotes = ` FROM notes n LEFT JOIN paper_style s ON n.id=s.id `
function present({font, ink, ...note}) {
  if (font && font !== 'ink') note.font = font
  if (ink) note.ink = JSON.parse(ink)
  return note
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
      CREATE INDEX IF NOT EXISTS notes_author ON notes(owner);
      CREATE TABLE IF NOT EXISTS paper_style (
        id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE, font TEXT, ink TEXT
      );
      CREATE TABLE IF NOT EXISTS reports (
        id TEXT REFERENCES notes(id) ON DELETE CASCADE, reporter TEXT, PRIMARY KEY(id, reporter)
      );
      CREATE TABLE IF NOT EXISTS limits (
        actor TEXT PRIMARY KEY, until INTEGER, writes INTEGER, reports INTEGER
      );
      CREATE INDEX IF NOT EXISTS next_limit ON limits(until);
    `)
  }

  directory(action, actor, data) {
    this.index ??= new PaperDirectory(this.sql)
    return this.ctx.storage.transactionSync(() => this.index.run(action, actor, data))
  }

  overview() {
    const last = this.sql.exec('SELECT MAX(sheet) AS n FROM notes WHERE hidden=0').one().n || 1
    const count = this.sql.exec('SELECT COUNT(*) AS n FROM notes WHERE sheet=? AND hidden=0', last).one().n
    return {version:1, publicSheets:count === seats ? last + 1 : last, latestCount:count === seats ? 0 : count, capacity:seats}
  }

  readSheet(requested, actor, info) {
    const last = this.overview().publicSheets
    const sheet = requested && requested <= last ? requested : last
    const notes = this.sql.exec(selectNotes + ', owner' + fromNotes +
      'WHERE sheet=? AND hidden=0 ORDER BY seat', sheet).toArray().map(({owner, ...row}) =>
        present({...row, ...(actor && owner === actor ? {mine:true} : {})}))
    return json({ sheet, last, notes, ...(info ? {paper:info} : {}) })
  }

  myNotes(actor, before) {
    const rows = this.sql.exec(selectNotes + ', sheet, hidden, n.rowid AS seq' + fromNotes +
      'WHERE owner=? AND n.rowid<? ORDER BY n.rowid DESC LIMIT 13',
      actor, before || Number.MAX_SAFE_INTEGER).toArray()
    const notes = rows.slice(0,12).map(({seq, ...row}) => present(row))
    return json({notes, next:rows.length > 12 ? rows[11].seq : null})
  }

  #allow(actor, verb) {
    const now = Date.now()
    this.sql.exec('DELETE FROM limits WHERE until<=?', now)
    const budget = this.sql.exec('SELECT * FROM limits WHERE actor=?', actor).toArray()[0]
      ?? { until: now + 60000, writes: 0, reports: 0 }
    if (verb === 'write' ? ++budget.writes > 60 : ++budget.reports > 12) return false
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
        if (sheet > this.overview().publicSheets ||
          this.sql.exec('SELECT id FROM notes WHERE sheet=? AND seat=? AND hidden=0', sheet, seat).toArray().length) return fail(409)
        if (!this.#allow(actor, verb)) return fail(429)
        const id = crypto.randomUUID()
        this.sql.exec('INSERT INTO notes VALUES (?,?,?,?,?,?,?,?,?,0)', id, actor, key, sheet, seat, text, from, color, Date.now())
        if (data.font !== 'ink' || data.ink.length) {
          this.sql.exec('INSERT INTO paper_style VALUES (?,?,?)', id, data.font, data.ink.length ? JSON.stringify(data.ink) : null)
        }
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
