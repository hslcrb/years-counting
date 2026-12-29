import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { defaultLook } from '../src/look-format.js';
import { isId, MINUTE } from '../worker/room.js';

// Only the workerd base class is unavailable in Node. Exercise the real routes,
// quota logic, SQLite statements and response serialization end to end.
const hooks = registerHooks({
  resolve(specifier, context, resolve) {
    if (specifier === 'cloudflare:workers') {
      return { url: 'data:text/javascript,export class DurableObject {}', shortCircuit: true };
    }
    return resolve(specifier, context);
  },
});
const { PresetGallery, galleryRequest } = await import('../worker/gallery.js');
hooks.deregister();

const origin = 'https://newyear.test';
const make = (name = '우리의 새해', look = defaultLook()) => ({ name, look });
const auth = key => ({ Authorization: 'Bearer ' + key });

function gallery(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys = ON');
  const values = new Map();
  let alarm = null;
  const storage = {
    sql: {
      exec(query, ...args) {
        if (query.includes('CREATE TABLE')) return db.exec(query);
        const rows = db.prepare(query).all(...args);
        return { toArray: () => rows, one: () => rows[0] };
      },
    },
    kv: {
      get: key => values.get(key),
      put: (key, value) => values.set(key, value),
    },
    getAlarm: async () => alarm,
    setAlarm: async next => { alarm = next; },
    transactionSync(callback) {
      db.exec('BEGIN');
      try {
        const result = callback();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  let store = new PresetGallery({ storage });
  const ctx = { exports: { PresetGallery: { getByName: name => name === 'public' && store } } };
  const send = (method, path = '', data, headers = {}) => galleryRequest(new Request(origin + '/api/presets' + path, {
    method,
    headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.1', ...headers },
    body: typeof data === 'string' || ArrayBuffer.isView(data) ? data : JSON.stringify(data),
  }), ctx);
  const publish = async (data = make(), ip = '192.0.2.1') => {
    const response = await send('POST', '', data, { 'CF-Connecting-IP': ip });
    assert.equal(response.status, 201);
    return response.json();
  };
  return {
    db, send, publish, values, get alarm() { return alarm; },
    restart: () => { store = new PresetGallery({ storage }); },
    cleanup: () => store.alarm(),
  };
}

test('a public URL restores an actual font and GIF, the feed contains neither files nor secrets', async t => {
  const { db, send, publish, restart } = gallery(t);
  const font = await readFile(new URL('../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', import.meta.url));
  const logo = 'data:image/gif;base64,R0lGODlhAQABAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAAAAAACwAAAAAAQABAAACAkQBACH5BAAAAAAALAAAAAABAAEAgAAA/wAAAAICRAEAOw==';
  const look = { ...defaultLook(), title: '20살 생일 축하한다 얘들아 ㅋ', font: 'custom',
    customFont: 'data:font/woff2;base64,' + font.toString('base64'), logo };
  const name = '🎂 함께라서 좋아';
  const { id, key } = await publish(make('  ' + name + ' ', look));
  assert.ok(isId(id) && isId(key) && id !== key);
  assert.notEqual(db.prepare('SELECT owner FROM presets').get().owner, key);
  restart();
  const response = await send('GET', '/' + id);
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  assert.match(response.headers.get('Content-Type'), /application\/json/);
  const record = await response.json();
  assert.ok(Number.isSafeInteger(record.created));
  assert.deepEqual(record, { id, name, created: record.created, look });
  const feed = await (await send('GET')).json();
  assert.deepEqual(feed, { items: [{ id, name, created: record.created, colors: look.colors, title: look.title }] });
});

test('invalid routes, cross-site writes, malformed JSON and oversized streams fail before a record is added', async t => {
  const { send, publish, db } = gallery(t);
  const { id, key } = await publish();
  for (const [method, path, data, headers, status] of [
    ['GET', '/public', null, {}, 404],
    ['GET', '/' + id + '/report', null, {}, 405],
    ['POST', '/' + id, make(), {}, 405],
    ['DELETE', '', null, auth(key), 405],
    ['POST', '', make(), { Origin: 'null' }, 403],
    ['POST', '/' + id + '/report', null, { Origin: 'https://other.test' }, 403],
    ['DELETE', '/' + id, null, { ...auth(key), Origin: 'https://other.test' }, 403],
    ['POST', '', make(), { 'Content-Type': 'text/plain' }, 415],
    ['POST', '', 'bad json', {}, 400],
    ['POST', '', new Uint8Array([0xff, 0xff]), {}, 400],
    ['POST', '', make(), { 'Content-Length': '1572865' }, 413],
    ['POST', '', '가'.repeat(524289), {}, 413],
  ]) {
    const response = await send(method, path, data ?? undefined, headers);
    assert.equal(response.status, status, method + ' ' + path);
    assert.ok((await response.json()).message);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM presets').get().n, 1);
});

test('the server revalidates names, abuse, scripts and asset types instead of trusting the editor', async t => {
  const { send, publish } = gallery(t);
  const normal = make('정치와 종교 이야기', { ...defaultLook(), title: '각자의 의견을 존중해요' });
  await publish(normal);
  const invalid = [
    make('  '), make('\u200b'), make('🌺'.repeat(41)), make('반갑\u202e습니다'), make('<script>alert(1)</script>'),
    { ...make(), key: 'untrusted' },
    make('a', { ...defaultLook(), background: 'https://untrusted.test/track.gif' }),
    make('b', { ...defaultLook(), logo: 'data:image/svg+xml;base64,PHN2Zz4=' }),
    make('c', { ...defaultLook(), customFont: 'data:font/woff2;base64,AA==' }),
    make('d', { ...defaultLook(), logo: 'data:image/png;base64,AAAA' }),
  ];
  const hostile = '죽어라';
  const blocked = [make(hostile), ...['brand', 'title', 'greeting'].map(k => make('폭죽', { ...defaultLook(), [k]: hostile }))];
  for (const [i, data] of [...invalid, ...blocked].entries()) {
    const response = await send('POST', '', data, { 'CF-Connecting-IP': '192.0.2.' + (i + 2) });
    assert.equal(response.status, i < invalid.length ? 400 : 422);
  }
  assert.equal((await (await send('GET')).json()).items.length, 1);
});

test('reports count distinct networks across restarts, hide direct reads and still allow owner deletion', async t => {
  const { db, values, publish, send, restart } = gallery(t);
  const { id, key } = await publish();
  const path = '/' + id;
  for (const invalid of [undefined, auth(id), auth(crypto.randomUUID())]) {
    assert.equal((await send('DELETE', path, undefined, invalid)).status, 403);
  }
  const report = ip => send('POST', path + '/report', undefined, { 'CF-Connecting-IP': ip });
  await report('2001:db8::1');
  restart();
  await report('2001:0db8:0:0::2');
  await report('192.0.2.2');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reports').get().n, 2);
  assert.equal((await send('GET', path)).status, 200);
  assert.equal((await report('192.0.2.3')).status, 200);
  assert.deepEqual(await (await send('GET')).json(), { items: [] });
  assert.equal((await send('GET', path)).status, 404);
  assert.equal((await report('192.0.2.4')).status, 404);
  assert.equal((await send('DELETE', path, undefined, auth(key))).status, 200);
  for (const table of ['presets', 'bodies', 'reports']) {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ' + table).get().n, 0);
  }
  assert.deepEqual(values.get('usage'), { bytes: 0, count: 0 });
});

test('write quotas survive reconnects, ignore client-supplied forwarding headers and expire', async t => {
  const g = gallery(t);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  for (let i = 0; i < 6; i++) await g.publish(make('작품' + i));
  g.restart();
  assert.equal((await g.send('POST', '', make(), { 'X-Forwarded-For': '192.0.2.200' })).status, 429);
  assert.equal(g.alarm, now + 10 * MINUTE);
  await g.publish(make(), '192.0.2.2');
  Date.now.mock.mockImplementation(() => now + 10 * MINUTE);
  await g.cleanup();
  assert.equal(g.db.prepare('SELECT COUNT(*) AS n FROM budgets').get().n, 0);
  await g.publish();
});

test('dropping off the newest 30 does not break a direct link and a full gallery keeps existing records', async t => {
  const { values, send, publish } = gallery(t);
  t.mock.method(Date, 'now', () => 12345);
  const first = await publish();
  for (let i = 0; i < 30; i++) await publish(make('작품' + i), '192.0.2.' + (i + 2));
  const { items } = await (await send('GET')).json();
  assert.equal(items.length, 30);
  assert.equal(items[0].name, '작품29');
  assert.equal(items[29].name, '작품0');
  for (const usage of [{ count: 10000, bytes: 0 }, { count: 31, bytes: 512 * 1024 ** 2 }]) {
    values.set('usage', usage);
    assert.equal((await send('POST', '', make())).status, 507);
    assert.equal((await send('GET', '/' + first.id)).status, 200);
  }
});

const credentials = (id, key) => ({ 'X-Preset-Id': id, 'X-Preset-Key': key });

test('pre-saved publication credentials must be a complete pair of distinct lowercase UUIDs', async t => {
  const { send } = gallery(t);
  const id = crypto.randomUUID();
  const key = crypto.randomUUID();
  for (const pair of [
    { 'X-Preset-Id': id }, { 'X-Preset-Key': key }, credentials('', ''), credentials(id, id),
    credentials('public', key), credentials(id, 'secret'), credentials(id, key.slice(0, 14) + '1' + key.slice(15)),
    credentials('ABCDABCD' + id.slice(8), key),
  ]) {
    const response = await send('POST', '', make(), pair);
    assert.equal(response.status, 400);
    assert.equal((await response.text()).includes(key), false);
  }
  assert.deepEqual(await (await send('GET')).json(), { items: [] });
});

test('simultaneous and later retries return one immutable item, even at the storage limit', async t => {
  const { send, restart, values } = gallery(t);
  const id = crypto.randomUUID();
  const key = crypto.randomUUID();
  const retry = () => send('POST', '', make(), credentials(id, key));
  const responses = await Promise.all([retry(), retry()]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 201]);
  for (const response of responses) assert.deepEqual(await response.json(), { id, key });
  const original = await (await send('GET', '/' + id)).text();
  const usage = values.get('usage');
  assert.equal(usage.count, 1);
  assert.equal(usage.bytes, Buffer.byteLength(original));
  restart();
  values.set('usage', { count: 10000, bytes: usage.bytes });
  const replay = await retry();
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), { id, key });
  assert.equal(await (await send('GET', '/' + id)).text(), original);
  assert.equal((await (await send('GET')).json()).items.length, 1);
  assert.deepEqual(values.get('usage'), { count: 10000, bytes: usage.bytes });
});

test('different credentials or content, hidden works and retired URLs all return the same conflict', async t => {
  const { send, publish, restart } = gallery(t);
  const { id, key } = await publish();
  const path = '/' + id;
  const pair = credentials(id, key);
  const wrong = credentials(id, crypto.randomUUID());
  const original = await (await send('GET', path)).text();
  const errors = [];
  async function conflict(data, headers) {
    const response = await send('POST', '', data, headers);
    assert.equal(response.status, 409);
    errors.push(await response.text());
  }
  await conflict(make(), wrong);
  await conflict(make('같은 그림, 다른 이름'), pair);
  await conflict(make('우리의 새해', { ...defaultLook(), title: '다른 그림' }), pair);
  assert.equal(await (await send('GET', path)).text(), original);
  for (let i = 1; i <= 3; i++) {
    await send('POST', path + '/report', undefined, { 'CF-Connecting-IP': '198.51.100.' + i });
  }
  await conflict(make(), pair);
  assert.equal((await send('GET', path)).status, 404);
  assert.equal((await send('DELETE', path, undefined, auth(key))).status, 200);
  restart();
  await conflict(make(), pair);
  await conflict(make(), { ...wrong, 'CF-Connecting-IP': '198.51.100.7' });
  assert.equal(new Set(errors).size, 1);
  assert.equal(errors[0].includes(key), false);
  assert.equal(errors[0].includes(wrong['X-Preset-Key']), false);
  assert.equal((await send('GET', path)).status, 404);
});

test('retrying a successful publication still consumes the normal write budget', async t => {
  const { send } = gallery(t);
  const pair = credentials(crypto.randomUUID(), crypto.randomUUID());
  const retry = () => send('POST', '', make(), pair);
  assert.equal((await retry()).status, 201);
  for (let i = 1; i < 6; i++) assert.equal((await retry()).status, 200);
  assert.equal((await retry()).status, 429);
});
