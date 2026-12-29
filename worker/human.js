import { DurableObject } from 'cloudflare:workers';
import { network } from './network.js';
import { DAY, MINUTE, isId, chatText } from './room.js';
import { compact, isAbusive } from './moderation.js';

const LEASE = 3 * MINUTE;
const WINDOW = 10 * MINUTE;
const limits = { create: 8, poll: 300, assigned: 24, answer: 20, report: 6, read: 600, delete: 64 };
const bad = '요청 형식을 확인해 주세요.';
const unavailable = '이 질문을 열 수 없어요. 처음 질문한 브라우저에서 확인해 주세요.';
const stale = '답변 시간이 끝났거나 사라진 질문이에요.';
const slow = '요청이 많아요. 잠시 후 다시 시도해 주세요.';
const headers = {
  'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox",
  'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
};
const result = (data, status = 200) => Response.json(data, { headers, status });
const fail = (status, message) => result({ message }, status);

async function hash(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

async function parse(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return fail(415, bad);
  }
  if (!request.body) return fail(400, bad);
  let count = 0;
  const chunks = [];
  for await (const chunk of request.body) {
    count += chunk.byteLength;
    if (count > 4096) return fail(413, bad);
    chunks.push(chunk);
  }
  const data = await new Response(new Blob(chunks)).json().catch(() => null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return fail(400, bad);
  return data;
}

function invalidText(text) {
  if (!text || !compact(text) || /[\p{C}&&[^\n\r\t]]/v.test(text.replace(/[\u200c\u200d]/g, ''))) {
    return '보이는 글자로 1~300자 이내로 입력해 주세요.';
  }
  if (isAbusive(text)) return '다른 사람을 위협하거나 비하하는 표현을 고쳐 주세요.';
  if (/(?:https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.|01[016789][. -]?\d{3,4}[. -]?\d{4}|\d{6}[ -]?[1-8]\d{6})/iu.test(text.normalize('NFKC'))) {
    return '개인정보나 외부 링크를 빼고 보내 주세요.';
  }
}

// No route lists questions, accepts a nominated respondent or discloses an owner's
// lookup ID with a task. The arbitrary server-side lease only works in one browser.
export async function humanRequest(request, ctx) {
  const { pathname, origin, protocol } = new URL(request.url);
  const match = /^\/api\/human\/(questions(?:\/([^/]+)(\/report)?)?|claim|answer|skip|report)$/.exec(pathname);
  if (!match || (match[2] && !isId(match[2]))) return fail(404, bad);
  const [, path, id, flag] = match;
  const { method } = request;
  const op = id ? flag ? 'answerReport' : method === 'GET' ? 'read' : 'delete' :
    path === 'questions' ? 'create' : path;
  const expected = op === 'read' ? 'GET' : op === 'delete' ? 'DELETE' : 'POST';
  if (method !== expected) return fail(405, bad);
  if ((method !== 'GET' && request.headers.get('Origin') !== origin) ||
      request.headers.get('Sec-Fetch-Site') === 'cross-site') return fail(403, bad);
  const bot = request.cf?.botManagement;
  if (!id && (bot?.verifiedBot || bot?.score === 1)) return fail(403, '자동 전송은 허용하지 않아요.');

  const cookie = request.headers.get('Cookie')?.match(/(?:^|;\s*)ny_human=([^;]+)/)?.[1];
  const issue = !id && !isId(cookie);
  const device = issue ? crypto.randomUUID() : cookie;
  let data;
  if (id) {
    const key = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!isId(key)) return fail(403, unavailable);
    data = { id, key };
  } else {
    data = await parse(request);
    if (data instanceof Response) return data;
    const fields = { create: 'id,key,question', claim: '', answer: 'answer,lease', skip: 'lease', report: 'lease' };
    if (Object.keys(data).sort().join(',') !== fields[op]) return fail(400, bad);
    if (op === 'create' && (!isId(data.id) || !isId(data.key) || data.key === data.id)) return fail(400, bad);
    if (op !== 'create' && op !== 'claim' && !isId(data.lease)) return fail(400, bad);
    if (op === 'create' || op === 'answer') {
      const field = op === 'create' ? 'question' : 'answer';
      data[field] = chatText(data[field], false);
      const message = invalidText(data[field]);
      if (message) return fail(422, message);
    }
  }

  try {
    const exchange = ctx.exports.HumanExchange.getByName('v1');
    // Verify that a responder can retain a first-party cookie before reserving a task.
    const response = issue && op === 'claim' ? result({ job: null, first: true }) :
      await exchange.handle(op, data, network(request), device ?? null);
    if (!issue) return response;
    const wrapped = new Response(response.body, response);
    const secure = protocol === 'https:' ? '; Secure' : '';
    wrapped.headers.set('Set-Cookie', 'ny_human=' + device + '; Path=/api/human/; HttpOnly; SameSite=Strict; Max-Age=31536000' + secure);
    return wrapped;
  } catch {
    return fail(503, '연결이 잠시 불안정해요. 다시 시도해 주세요.');
  }
}

export class HumanExchange extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    this.salt = this.storage.kv.get('salt');
    if (!this.salt) {
      this.salt = crypto.randomUUID();
      this.storage.kv.put('salt', this.salt);
    }
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS letters (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, sender TEXT, question TEXT NOT NULL,
        created INTEGER NOT NULL, answer TEXT, answered INTEGER,
        reported INTEGER DEFAULT 0, blocked INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS waiting ON letters(created)
        WHERE answered IS NULL AND blocked = 0;
      CREATE TABLE IF NOT EXISTS retired (id TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS leases (
        lease TEXT PRIMARY KEY, task TEXT UNIQUE REFERENCES letters(id) ON DELETE CASCADE,
        reader TEXT UNIQUE, expires INTEGER
      );
      CREATE TABLE IF NOT EXISTS ignored (
        task TEXT REFERENCES letters(id) ON DELETE CASCADE, reader TEXT, expires INTEGER,
        PRIMARY KEY(task,reader)
      );
      CREATE TABLE IF NOT EXISTS votes (
        task TEXT REFERENCES letters(id) ON DELETE CASCADE, voter TEXT, expires INTEGER,
        PRIMARY KEY(task,voter)
      );
      CREATE TABLE IF NOT EXISTS budgets (
        actor TEXT PRIMARY KEY, counts TEXT, expires INTEGER
      );
      CREATE INDEX IF NOT EXISTS budgets_due ON budgets(expires);
      CREATE INDEX IF NOT EXISTS ignored_due ON ignored(expires);
      CREATE INDEX IF NOT EXISTS votes_due ON votes(expires);
      CREATE INDEX IF NOT EXISTS leases_due ON leases(expires)
    `);
  }

  #spend(actor, action, now) {
    const [prior] = this.sql.exec('SELECT counts, expires FROM budgets WHERE actor = ?', actor).toArray();
    if (!prior && this.sql.exec('SELECT COUNT(*) AS n FROM budgets').one().n >= 4096) return false;
    const active = prior?.expires > now;
    const counts = active ? JSON.parse(prior.counts) : {};
    counts[action] = (counts[action] || 0) + 1;
    if (counts[action] > limits[action]) return false;
    this.sql.exec('INSERT OR REPLACE INTO budgets VALUES (?, ?, ?)',
      actor, JSON.stringify(counts), active ? prior.expires : now + WINDOW);
    return true;
  }

  async alarm() {
    const now = Date.now();
    let next = Infinity;
    for (const table of ['leases', 'ignored', 'votes', 'budgets']) {
      this.sql.exec('DELETE FROM ' + table + ' WHERE expires <= ?', now);
      const { due } = this.sql.exec('SELECT MIN(expires) AS due FROM ' + table).one();
      if (due !== null) next = Math.min(next, due);
    }
    if (Number.isFinite(next)) await this.storage.setAlarm(next);
  }

  async handle(op, data, client, device) {
    const [actor, browser, owner] = await Promise.all([
      hash(this.salt + ':budget:' + client),
      device && hash(this.salt + ':browser:' + device),
      data.key && hash(this.salt + ':owner:' + data.id + ':' + data.key),
    ]);
    // Scope a vote to one task. A longer-lived vote must not extend the
    // network's short-lived request budget identifier.
    let voter;
    if (op === 'report') {
      const [reservation] = this.sql.exec('SELECT task FROM leases WHERE lease = ? AND reader = ?',
        data.lease, browser).toArray();
      if (reservation) voter = await hash(this.salt + ':report:' + reservation.task + ':' + client);
    }
    const due = await this.storage.getAlarm();
    if (due === null || due > Date.now() + LEASE) await this.storage.setAlarm(Date.now() + LEASE);
    const now = Date.now();
    const action = { claim: 'poll', skip: 'poll', answerReport: 'report' }[op] || op;
    if (!this.#spend(actor, action, now)) return fail(429, slow);
    if (op === 'create') return this.#create(data, owner, browser, now);
    if (op === 'claim') return this.#claim(actor, browser, now);
    if (data.key) return this.#owner(op, data.id, owner);

    // Lease, browser, expiration and the one-answer predicate are evaluated
    // together. No await can admit a second claimant before commit.
    return this.storage.transactionSync(() => {
      const [task] = this.sql.exec(`SELECT l.id FROM leases a JOIN letters l ON l.id = a.task
        WHERE a.lease = ? AND a.reader = ? AND a.expires > ? AND l.sender <> ?
          AND l.answered IS NULL AND l.blocked = 0`, data.lease, browser, now, browser).toArray();
      if (!task || (op === 'report' && !voter)) return fail(409, stale);
      const { id } = task;
      this.sql.exec('DELETE FROM leases WHERE task = ?', id);
      if (op === 'answer') {
        const updated = this.sql.exec(`UPDATE letters SET answer = ?, answered = ?, sender = NULL
          WHERE id = ? AND answered IS NULL AND blocked = 0 RETURNING id`, data.answer, now, id).toArray();
        if (!updated.length) return fail(409, stale);
        this.sql.exec('DELETE FROM ignored WHERE task = ?', id);
        this.sql.exec('DELETE FROM votes WHERE task = ?', id);
        return result({ ok: true });
      }
      this.sql.exec('INSERT OR REPLACE INTO ignored VALUES (?, ?, ?)', id, browser, now + WINDOW);
      if (op === 'report') {
        this.sql.exec('DELETE FROM votes WHERE task = ? AND expires <= ?', id, now);
        this.sql.exec('INSERT OR IGNORE INTO votes VALUES (?, ?, ?)', id, voter, now + DAY);
        if (this.sql.exec('SELECT COUNT(*) AS n FROM votes WHERE task = ?', id).one().n >= 3) {
          this.sql.exec('UPDATE letters SET blocked = 1, sender = NULL WHERE id = ?', id);
          this.sql.exec('DELETE FROM ignored WHERE task = ?', id);
          this.sql.exec('DELETE FROM votes WHERE task = ?', id);
        }
      }
      return result({ ok: true });
    });
  }

  #create({ id, question }, owner, browser, now) {
    return this.storage.transactionSync(() => {
      const [old] = this.sql.exec('SELECT owner, question, created FROM letters WHERE id = ?', id).toArray();
      if (old && old.owner === owner && old.question === question) return result({ id, created: old.created });
      if (old || this.sql.exec('SELECT id FROM retired WHERE id = ?', id).toArray().length) {
        return fail(409, '이 질문 번호는 이미 사용됐어요.');
      }
      const waiting = this.sql.exec('SELECT COUNT(*) AS n FROM letters WHERE answered IS NULL AND blocked = 0').one().n;
      const count = this.storage.kv.get('count') ?? 0;
      if (waiting >= 4096 || count >= 100000) return fail(507, '지금은 받을 수 있는 질문이 가득 찼어요.');
      this.sql.exec('INSERT INTO letters(id, owner, sender, question, created) VALUES (?, ?, ?, ?, ?)',
        id, owner, browser, question, now);
      this.storage.kv.put('count', count + 1);
      return result({ id, created: now }, 201);
    });
  }

  #claim(actor, reader, now) {
    return this.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM leases WHERE expires <= ?', now);
      const [active] = this.sql.exec(`SELECT question, lease, expires FROM letters JOIN leases ON task = id
        WHERE reader = ?`, reader).toArray();
      if (active) return result({ job: active, now });
      const [item] = this.sql.exec(`SELECT id, question FROM letters
        WHERE answered IS NULL AND blocked = 0 AND sender <> ?
          AND NOT EXISTS (SELECT 1 FROM leases WHERE task = letters.id)
          AND NOT EXISTS (SELECT 1 FROM ignored WHERE task = letters.id AND reader = ? AND expires > ?)
        ORDER BY random() LIMIT 1`, reader, reader, now).toArray();
      if (!item) return result({ job: null });
      if (!this.#spend(actor, 'assigned', now)) return fail(429, slow);
      const lease = crypto.randomUUID();
      const expires = now + LEASE;
      this.sql.exec('INSERT INTO leases VALUES (?, ?, ?, ?)', lease, item.id, reader, expires);
      return result({ job: { lease, expires, question: item.question }, now });
    });
  }

  #owner(op, id, owner) {
    const [row] = this.sql.exec(`SELECT id, question, created, answer, answered, reported, blocked
      FROM letters WHERE id = ? AND owner = ?`, id, owner).toArray();
    if (!row) return fail(404, unavailable);
    if (op === 'delete') {
      this.storage.transactionSync(() => {
        this.sql.exec('DELETE FROM letters WHERE id = ?', id);
        this.sql.exec('INSERT INTO retired VALUES (?)', id);
        this.storage.kv.put('count', (this.storage.kv.get('count') ?? 1) - 1);
      });
      return result({ ok: true });
    }
    if (op === 'answerReport') {
      if (row.answered === null) return fail(409, '도착한 답변이 없어요.');
      this.sql.exec('UPDATE letters SET reported = 1 WHERE id = ?', id);
      return result({ ok: true });
    }
    return result({ ...row, reported: !!row.reported, blocked: !!row.blocked,
      answer: row.reported ? null : row.answer });
  }
}
