// Memberships live in one index. Each paper's notes and socket fan-out live in a
// separate Durable Object. Neither an opaque paper ID nor a peer binding grants access.
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export function normalizeCode(value) {
  if (typeof value !== 'string' || value.length > 40) return null
  const code = value.replace(/[ -]/g, '').toUpperCase()
  return /^[A-HJ-NP-Z2-9]{16}$/.test(code) ? code : null
}

function freshCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => alphabet[b & 31]).join('')
}

function summary(row) {
  return {id: row.id, title: row.title, owner: !!row.owner}
}

export class PaperDirectory {
  constructor(sql) {
    this.sql = sql
    sql.exec(`
      CREATE TABLE IF NOT EXISTS papers (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, creator TEXT NOT NULL,
        code TEXT UNIQUE NOT NULL, nonce TEXT NOT NULL, UNIQUE(creator,nonce)
      );
      CREATE TABLE IF NOT EXISTS members (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, paper TEXT REFERENCES papers(id) ON DELETE CASCADE,
        actor TEXT NOT NULL, UNIQUE(paper, actor)
      );
      CREATE INDEX IF NOT EXISTS member_list ON members(actor,seq DESC);
      CREATE TABLE IF NOT EXISTS attempts (actor TEXT PRIMARY KEY, until INTEGER, n INTEGER);
      CREATE INDEX IF NOT EXISTS expired_attempts ON attempts(until);
    `)
  }

  lookup(actor, id) {
    const row = this.sql.exec(`SELECT id, title, creator=actor AS owner, code FROM papers
      JOIN members ON id=paper WHERE actor=? AND id=?`, actor, id).toArray()[0]
    if (!row) return null
    return {...summary(row), ...(row.owner ? {code:row.code} : {})}
  }

  run(action, actor, data) {
    const sql = this.sql
    if (action === 'access') return this.lookup(actor, data)
    if (action === 'list') {
      const rows = sql.exec(`SELECT id, title, creator=actor AS owner, seq FROM members
        JOIN papers ON paper=id WHERE actor=? AND seq<? ORDER BY seq DESC LIMIT 25`,
        actor, data || Number.MAX_SAFE_INTEGER).toArray()
      return {papers: rows.slice(0,24).map(summary), next: rows.length > 24 ? rows[23].seq : null}
    }
    const now = Date.now()
    sql.exec('DELETE FROM attempts WHERE until<=?', now)
    const rate = sql.exec('SELECT n FROM attempts WHERE actor=?', actor).toArray()[0]
    if (rate?.n >= 30) return {error:429}
    sql.exec(`INSERT INTO attempts VALUES(?,?,1)
      ON CONFLICT(actor) DO UPDATE SET n=n+1`, actor, now + 60000)
    if (action === 'create') {
      const prior = sql.exec('SELECT id FROM papers WHERE creator=? AND nonce=?', actor, data.key).toArray()[0]
      if (prior) return this.lookup(actor, prior.id)
      const id = crypto.randomUUID()
      sql.exec('INSERT INTO papers VALUES(?,?,?,?,?)', id, data.title, actor, freshCode(), data.key)
      sql.exec('INSERT INTO members(paper,actor) VALUES(?,?)', id, actor)
      return this.lookup(actor, id)
    }
    if (action === 'join') {
      const row = sql.exec('SELECT id FROM papers WHERE code=?', data).toArray()[0]
      if (!row) return {error:404}
      sql.exec('INSERT OR IGNORE INTO members(paper,actor) VALUES(?,?)', row.id, actor)
      return this.lookup(actor, row.id)
    }
    if (action === 'rotate' && this.lookup(actor, data)?.owner) {
      sql.exec('UPDATE papers SET code=? WHERE id=?', freshCode(), data)
      return this.lookup(actor, data)
    }
    return {error:404}
  }
}
