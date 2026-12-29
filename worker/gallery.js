import { DurableObject } from 'cloudflare:workers';
import { validateLook } from '../src/look-format.js';
import { isAbusive } from './moderation.js';
import { isId, MINUTE } from './room.js';

const MAX_UPLOAD = 1536 * 1024;
const CAPACITY = 512 * 1024 ** 2;
const WINDOW = 10 * MINUTE;
const missing = '프리셋을 찾을 수 없거나 공개가 중단됐어요.';
const invalid = '프리셋 형식을 확인해 주세요.';
const tooLarge = '공개할 설정은 이미지와 글꼴을 합쳐 1.5MiB까지 올릴 수 있어요.';
const denied = '처음 공개한 기기의 삭제 키가 필요해요.';
const conflict = '이미 사용한 작품 주소예요. 새 주소로 다시 공개해 주세요.';
const headers = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'private, no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'X-Content-Type-Options': 'nosniff',
};
const fail = (status, message) => Response.json({ message }, { status, headers });
const ok = () => Response.json({ ok: true }, { headers });
const encode = text => new TextEncoder().encode(text);

async function hash(text) {
  const bytes = await crypto.subtle.digest('SHA-256', encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

// Collapse rotating IPv6 interface identifiers to the same /64. Cloudflare
// sets CF-Connecting-IP on inbound requests. Never trust X-Forwarded-For.
function network(request) {
  const address = request.headers.get('CF-Connecting-IP') || 'local';
  if (!address.includes(':')) return address;
  const [left, right = ''] = address.split('::');
  const first = left ? left.split(':') : [];
  const last = right ? right.split(':') : [];
  const middle = Array(Math.max(0, 8 - first.length - last.length)).fill('0');
  return [...first, ...middle, ...last].slice(0, 4).map(n => parseInt(n, 16).toString(16)).join(':');
}

// Stop reading chunked uploads before they reach the single shared object.
async function readUpload(request) {
  if (!request.body) return fail(400, invalid);
  if (Number(request.headers.get('Content-Length')) > MAX_UPLOAD) return fail(413, tooLarge);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    for await (const chunk of request.body) {
      size += chunk.byteLength;
      if (size > MAX_UPLOAD) return fail(413, tooLarge);
      text += decoder.decode(chunk, { stream: true });
    }
    return text + decoder.decode();
  } catch {
    return fail(400, invalid);
  }
}

export async function galleryRequest(request, ctx) {
  const { pathname, origin } = new URL(request.url);
  const match = /^\/api\/presets(?:\/([^/]+)(\/report)?)?$/.exec(pathname);
  if (!match || (match[1] && !isId(match[1]))) return fail(404, missing);
  const [, id, report] = match;
  const method = request.method;
  let action;
  let value;
  if (method === 'GET' && !report) action = id ? 'read' : 'list';
  else if (method === 'POST' && !id) action = 'publish';
  else if (method === 'POST' && report) action = 'report';
  else if (method === 'DELETE' && id && !report) action = 'remove';
  else return fail(405, '지원하지 않는 요청이에요.');

  if (method !== 'GET' && request.headers.get('Origin') !== origin) return fail(403, '출처를 확인해 주세요.');
  if (action === 'publish') {
    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return fail(415, invalid);
    }
    const requested = request.headers.get('X-Preset-Id');
    const key = request.headers.get('X-Preset-Key');
    if ((requested !== null || key !== null) && (!isId(requested) || !isId(key) || requested === key)) {
      return fail(400, invalid);
    }
    const text = await readUpload(request);
    if (text instanceof Response) return text;
    value = { text, id: requested ?? crypto.randomUUID(), key: key ?? crypto.randomUUID() };
  } else if (action === 'remove') {
    const key = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!isId(key)) return fail(403, denied);
    value = await hash('delete:' + key);
  }
  try {
    return await ctx.exports.PresetGallery.getByName('public').handle(
      action, id, method === 'GET' ? null : network(request), value,
    );
  } catch {
    return fail(503, '창작마당에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.');
  }
}

function submission(text) {
  const data = JSON.parse(text);
  if (typeof data?.name !== 'string' || Object.keys(data).length !== 2 || !Object.hasOwn(data, 'look')) return null;
  const name = data.name.trim();
  if (!name || name.length > 80 || [...name].length > 40 || !/[^\p{Z}\p{C}\p{M}]/u.test(name) ||
      /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(name)) return null;
  const look = validateLook(data.look);
  const fields = [name, look.title, look.brand, look.greeting];
  if (fields.some(field => /<\/?[a-z][^>]*>/i.test(field))) return null;
  if (fields.some(field => isAbusive(field))) return { blocked: true };
  return { name, look };
}

export class PresetGallery extends DurableObject {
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
      CREATE TABLE IF NOT EXISTS presets (
        id TEXT PRIMARY KEY, name TEXT, title TEXT, colors TEXT, created INTEGER,
        owner TEXT, bytes INTEGER, hidden INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS public_feed ON presets(hidden, created);
      CREATE TABLE IF NOT EXISTS bodies (
        id TEXT PRIMARY KEY REFERENCES presets(id) ON DELETE CASCADE, document TEXT
      );
      CREATE TABLE IF NOT EXISTS reports (
        id TEXT REFERENCES presets(id) ON DELETE CASCADE, reporter TEXT, PRIMARY KEY(id, reporter)
      );
      CREATE TABLE IF NOT EXISTS retired (id TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS budgets (
        actor TEXT PRIMARY KEY, expires INTEGER, publish INTEGER, report INTEGER, remove INTEGER
      )
    `);
  }

  async #allow(actor, action) {
    const now = Date.now();
    const [prior] = this.sql.exec('SELECT * FROM budgets WHERE actor = ?', actor).toArray();
    if (!prior && this.sql.exec('SELECT COUNT(*) AS n FROM budgets').one().n >= 4096) return false;
    const budget = prior?.expires > now ? prior : { expires: now + WINDOW, publish: 0, report: 0, remove: 0 };
    if (++budget[action] > { publish: 6, report: 12, remove: 30 }[action]) return false;
    this.sql.exec('INSERT OR REPLACE INTO budgets VALUES (?, ?, ?, ?, ?)',
      actor, budget.expires, budget.publish, budget.report, budget.remove);
    if (await this.storage.getAlarm() === null) await this.storage.setAlarm(budget.expires);
    return true;
  }

  async alarm() {
    this.sql.exec('DELETE FROM budgets WHERE expires <= ?', Date.now());
    const { next } = this.sql.exec('SELECT MIN(expires) AS next FROM budgets').one();
    if (next !== null) await this.storage.setAlarm(next);
  }

  async handle(action, id, client, value) {
    if (action === 'list') {
      const items = this.sql.exec(`SELECT id, name, title, colors, created FROM presets
        WHERE hidden = 0 ORDER BY created DESC, rowid DESC LIMIT 30`)
        .toArray().map(row => ({ ...row, colors: JSON.parse(row.colors) }));
      return Response.json({ items }, { headers });
    }
    if (action === 'read') {
      const [row] = this.sql.exec(`SELECT document FROM bodies JOIN presets USING(id)
        WHERE id = ? AND hidden = 0`, id).toArray();
      return row ? new Response(row.document, { headers }) : fail(404, missing);
    }
    const actor = await hash(this.salt + ':budget:' + client);
    if (!await this.#allow(actor, action)) return fail(429, '요청이 많아요. 잠시 후 다시 시도해 주세요.');
    if (action === 'publish') return this.#publish(value);
    if (action === 'remove') return this.#remove(id, value);
    if (action !== 'report') return fail(405, invalid);
    const reporter = await hash(this.salt + ':report:' + id + ':' + client);
    // Only count independent reports while the item is still public.
    return this.storage.transactionSync(() => {
      const [item] = this.sql.exec('SELECT id FROM presets WHERE id = ? AND hidden = 0', id).toArray();
      if (!item) return fail(404, missing);
      this.sql.exec('INSERT OR IGNORE INTO reports VALUES (?, ?)', id, reporter);
      if (this.sql.exec('SELECT COUNT(*) AS n FROM reports WHERE id = ?', id).one().n >= 3) {
        this.sql.exec('UPDATE presets SET hidden = 1 WHERE id = ?', id);
      }
      return ok();
    });
  }

  async #publish({ text, id, key }) {
    let data;
    try { data = submission(text); } catch { return fail(400, invalid); }
    if (!data) return fail(400, invalid);
    if (data.blocked) return fail(422, '모욕이나 위협이 담긴 문구는 공개할 수 없어요.');
    const { name, look } = data;
    const owner = await hash('delete:' + key);
    return this.storage.transactionSync(() => {
      const [prior] = this.sql.exec('SELECT owner, hidden, created FROM presets WHERE id = ?', id).toArray();
      if (prior && (prior.hidden || prior.owner !== owner)) return fail(409, conflict);
      const created = prior?.created ?? Date.now();
      const document = JSON.stringify({ id, name, created, look });
      if (prior) {
        // Retry after a lost response. Keep the original timestamp, feed order and storage usage.
        const saved = this.sql.exec('SELECT document FROM bodies WHERE id = ?', id).one();
        if (saved.document !== document) return fail(409, conflict);
        return Response.json({ id, key }, { headers });
      }
      if (this.sql.exec('SELECT id FROM retired WHERE id = ?', id).toArray().length) return fail(409, conflict);
      const bytes = encode(document).byteLength;
      const usage = this.storage.kv.get('usage') ?? { bytes: 0, count: 0 };
      // A full gallery refuses new uploads instead of silently breaking old URLs.
      if (usage.bytes + bytes > CAPACITY || usage.count >= 10_000) {
        return fail(507, '창작마당이 가득 찼어요. 설정 파일을 내려받아 보관해 주세요.');
      }
      this.sql.exec(`INSERT INTO presets (id, name, title, colors, created, owner, bytes)
        VALUES (?, ?, ?, ?, ?, ?, ?)`, id, name, look.title, JSON.stringify(look.colors), created, owner, bytes);
      this.sql.exec('INSERT INTO bodies VALUES (?, ?)', id, document);
      this.storage.kv.put('usage', { count: usage.count + 1, bytes: usage.bytes + bytes });
      return Response.json({ id, key }, { status: 201, headers });
    });
  }

  #remove(id, owner) {
    return this.storage.transactionSync(() => {
      const [item] = this.sql.exec('SELECT owner, bytes FROM presets WHERE id = ?', id).toArray();
      if (!item) return fail(404, missing);
      if (item.owner !== owner) return fail(403, denied);
      this.sql.exec('DELETE FROM presets WHERE id = ?', id);
      // A client-chosen UUID must never allow reuse of a previously shared URL.
      this.sql.exec('INSERT INTO retired VALUES (?)', id);
      const usage = this.storage.kv.get('usage');
      this.storage.kv.put('usage', { count: usage.count - 1, bytes: usage.bytes - item.bytes });
      return ok();
    });
  }
}
