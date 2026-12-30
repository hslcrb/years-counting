import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  DAY, HOUR, MINUTE, anonymousUser, cleanup, consume, createTables, hasCapacity,
  historyPage, loadMedia, newVideo, remove, report, resolveMedia, save, trim,
} from '../worker/room.js';

const hooks = registerHooks({
  resolve(specifier, context, resolve) {
    if (specifier !== 'cloudflare:workers') return resolve(specifier, context);
    const base = 'export class WorkerEntrypoint {} export class DurableObject { constructor(ctx){this.ctx=ctx} }';
    return { url: 'data:text/javascript,' + encodeURIComponent(base), shortCircuit: true };
  },
});
const { CountdownRoom } = await import('../worker/index.js');
hooks.deregister();
globalThis.WebSocketRequestResponsePair = class {};

function database(t, migrate = true) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys = ON');
  const sql = {
    exec(query, ...params) {
      if (query.includes('CREATE TABLE')) return db.exec(query);
      const rows = db.prepare(query).all(...params);
      return { one: () => rows[0], toArray: () => rows };
    },
  };
  if (migrate) createTables(sql);
  return sql;
}

const author = anonymousUser();
const owner = { self: author, host: false };
const make = (fields = {}) => ({ id: crypto.randomUUID(), author, text: '새해', at: 0, image: false, ...fields });
const file = { mime: 'image/gif', bytes: Uint8Array.of(1, 2), fingerprint: 'same' };

test('older pages stay bounded and stable across tied clocks, deletion of the cursor and new arrivals', t => {
  const sql = database(t);
  const messages = Array.from({ length: 151 }, () => make());
  for (const message of messages) save(sql, message);
  const now = 365 * DAY;
  assert.deepEqual(trim(sql, now), []);
  const page = historyPage(sql, now);
  assert.equal(page.next, '92');
  assert.deepEqual(page.messages, messages.slice(91));
  assert.ok(remove(sql, page.messages[0].id, owner));
  assert.ok(remove(sql, messages.at(-1).id, owner));
  const latest = make();
  save(sql, latest);
  assert.equal(sql.exec('SELECT seq FROM timeline WHERE id = ?', latest.id).one().seq, 152);
  const older = historyPage(sql, now, page.next);
  assert.deepEqual(older, { next: '32', messages: messages.slice(31, 91) });
  assert.deepEqual(historyPage(sql, now, older.next), { next: null, messages: messages.slice(0, 31) });
  for (const invalid of [42, '0', '-1', '2.5', '01', ' 1', ['1'], '9007199254740992']) {
    assert.equal(historyPage(sql, now, invalid), null);
  }
  for (let i = 0; i < 30; i++) assert.ok(consume(sql, 'client', 'history', 1));
  assert.equal(consume(sql, 'client', 'history', 2), false);
  assert.equal(consume(sql, 'client', 'history', MINUTE + 1), true);
});

test('v2 migration retains old IDs, votes and expiry without promoting a legacy asset into the archive', t => {
  const sql = database(t, false);
  sql.exec(`
    CREATE TABLE messages (id TEXT PRIMARY KEY, author TEXT, sent INTEGER, image INTEGER, content TEXT);
    CREATE TABLE reports (id TEXT REFERENCES messages(id) ON DELETE CASCADE, voter TEXT, PRIMARY KEY(id, voter));
    CREATE TABLE shared_media (id TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes BLOB NOT NULL, fingerprint TEXT);
    CREATE TABLE media_refs (id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
      asset TEXT NOT NULL REFERENCES shared_media(id));
  `);
  const old = make({ image: true });
  sql.exec('INSERT INTO messages VALUES (?,?,?,?,?)', old.id, author.id, old.at, 1, JSON.stringify(old));
  sql.exec('INSERT INTO reports VALUES (?,?)', old.id, 'old');
  sql.exec('INSERT INTO shared_media VALUES (?,?,?,?)', old.id, file.mime, file.bytes, file.fingerprint);
  sql.exec('INSERT INTO media_refs VALUES (?,?)', old.id, old.id);
  createTables(sql);
  const current = make({ at: 1 });
  save(sql, current, null, 'private');
  createTables(sql);
  assert.deepEqual(historyPage(sql, 1).messages, [{ ...old, expires: HOUR }, current]);
  assert.equal(sql.exec('SELECT expires FROM reports').one().expires, HOUR);
  assert.equal(sql.exec('SELECT posts FROM room_usage').one().posts, 2);
  assert.equal(resolveMedia(sql, old.id, null, 1).id, old.id);
  assert.equal(resolveMedia(sql, old.id, null, 1, true), undefined);
  assert.equal(resolveMedia(sql, null, file.fingerprint, 1, true), undefined);
  assert.deepEqual(historyPage(sql, HOUR).messages, [current]);
  assert.equal(loadMedia(sql, old.id, HOUR), undefined);
  trim(sql, HOUR);
  assert.equal(sql.exec('SELECT COUNT(*) AS n FROM reports').one().n, 0);
  assert.equal(sql.exec('SELECT media FROM room_usage').one().media, 0);
  assert.deepEqual(historyPage(sql, 500 * DAY).messages, [current]);
});

test('neither legacy trimming nor high water marks evict archives, a shared image is charged once', t => {
  const sql = database(t);
  const images = Array.from({ length: 13 }, () => make({ image: true }));
  for (const [i, message] of images.entries()) save(sql, message, { ...file, fingerprint: 'img' + i });
  const first = images[0];
  const repost = make({ image: true, mediaId: first.id });
  save(sql, repost);
  assert.equal(sql.exec('SELECT media FROM room_usage').one().media, 13 * (4096 + file.bytes.length));
  for (let i = 0; i < 82; i++) save(sql, make({ expires: HOUR }));
  assert.equal(trim(sql, 1).length, 2);
  assert.equal(trim(sql, HOUR).length, 80);
  assert.deepEqual(historyPage(sql, DAY).messages, [...images, repost]);
  assert.ok(remove(sql, first.id, owner));
  assert.deepEqual(loadMedia(sql, first.id, DAY).bytes, file.bytes);
  assert.equal(resolveMedia(sql, first.id, null, DAY, true).id, first.id);
  assert.ok(remove(sql, repost.id, owner));
  assert.equal(loadMedia(sql, first.id, DAY), undefined);
  assert.equal(sql.exec('SELECT media FROM room_usage').one().media, 12 * (4096 + file.bytes.length));
  sql.exec('UPDATE room_usage SET media = ?', 512 * 1024 ** 2);
  assert.equal(hasCapacity(sql, 1), false);
  assert.equal(hasCapacity(sql, 0), true);
  sql.exec('UPDATE room_usage SET posts = ?', 256 * 1024 ** 2 / 4096);
  assert.equal(hasCapacity(sql, 0), false);
  assert.deepEqual(historyPage(sql, DAY).messages, images.slice(1));
  assert.ok(remove(sql, images[1].id, owner));
  assert.equal(hasCapacity(sql, 0), true);
});

test('security rows and votes expire independently, expire in batches and cascade on removal', t => {
  const sql = database(t);
  const message = make();
  save(sql, message, null, 'hidden');
  const week = 7 * DAY;
  assert.equal(report(sql, message.id, 'a', 'one', 0), 'hidden');
  assert.equal(report(sql, message.id, 'b', 'two', 1), 'hidden');
  assert.equal(cleanup(sql, week - 1), week);
  assert.equal(report(sql, message.id, 'c', 'three', week), 'hidden');
  assert.equal(cleanup(sql, week), week + 1);
  assert.equal(sql.exec('SELECT COUNT(*) AS n FROM safety').one().n, 0);
  assert.equal(cleanup(sql, week * 2), null);
  assert.equal(sql.exec('SELECT COUNT(*) AS n FROM reports').one().n, 0);
  assert.deepEqual(historyPage(sql, week * 2).messages, [message]);
  const next = make();
  save(sql, next, null, 'sensitive');
  for (const voter of ['x', 'y', 'z']) report(sql, next.id, voter, voter, 10);
  assert.equal(sql.exec('SELECT COUNT(*) AS n FROM safety').one().n, 0);
  for (let i = 0; i < 513; i++) save(sql, make(), null, 'batch');
  assert.equal(cleanup(sql, week), week);
  assert.equal(sql.exec('SELECT COUNT(*) AS n FROM safety').one().n, 1);
  assert.equal(cleanup(sql, week), null);
});

function privateRoom(t) {
  const values = new Map();
  const events = [];
  let alarm = null;
  let session = { self: anonymousUser(), client: 'network-digest', host: false, identified: false };
  const ws = {
    readyState: WebSocket.OPEN, close() { this.readyState = WebSocket.CLOSED; },
    serializeAttachment(data) { session = data; }, deserializeAttachment: () => session,
    send: data => events.push(JSON.parse(data)),
  };
  const sql = database(t, false);
  const storage = {
    sql, kv: { get: k => values.get(k), put: (k, v) => values.set(k, v) },
    getAlarm: async () => alarm, setAlarm: async next => { alarm = next; },
    deleteAll: async () => values.clear(),
    transactionSync(callback) {
      sql.exec('BEGIN');
      try {
        const result = callback();
        sql.exec('COMMIT');
        return result;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const ctx = { id: crypto.randomUUID(), getWebSockets: () => [ws], setWebSocketAutoResponse() {}, storage };
  let room = new CountdownRoom(ctx);
  return {
    values, sql, events,
    create: () => room.create(newVideo('abcdefghijk', Date.now()), 'host-hash'),
    wake() { room = new CountdownRoom(ctx); },
    close() { room.webSocketClose(ws); },
    fire() { alarm = null; return room.alarm(); },
    get alarm() { return alarm; },
    async send(data) {
      await room.webSocketMessage(ws, JSON.stringify(data));
      return events.at(-1);
    },
  };
}

test('an empty invitation expires, an archived invitation and author rights survive alarms and hibernation', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const empty = privateRoom(t);
  await empty.create();
  assert.equal(empty.alarm, DAY);
  empty.close();
  t.mock.timers.tick(DAY);
  await empty.fire();
  assert.equal(empty.values.size, 0);

  const room = privateRoom(t);
  await room.create();
  const key = crypto.randomUUID();
  const send = room.send;
  assert.equal((await send({ type: 'chat', text: '대기' })).type, 'error');
  await send({ type: 'identify', key });
  const old = (await send({ type: 'chat', text: '예전 탭', archive: true })).message;
  assert.equal(old.expires, DAY + HOUR);
  assert.equal(room.values.get('expires'), 2 * DAY);
  const identity = await send({ type: 'identify', key, archive: true });
  const current = (await send({ type: 'chat', text: '기록' })).message;
  assert.equal(current.expires, undefined);
  assert.equal(room.values.get('expires'), null);
  const early = await send({ type: 'history', before: '2' });
  assert.deepEqual(early, { type: 'history', before: '2', messages: [old], next: null });
  assert.equal((await send({ type: 'history', before: 2 })).type, 'error');
  assert.equal((await send({ type: 'report', id: current.id })).type, 'error');
  room.wake();
  await send({ type: 'chat', text: '같은 날' });
  t.mock.timers.tick(DAY);
  await room.fire();
  await send({ type: 'chat', text: '다음 날' });
  const markers = room.sql.exec('SELECT marker FROM safety ORDER BY rowid').toArray().map(r => r.marker);
  assert.equal(markers.length, 3);
  assert.equal(markers[0], markers[1]);
  assert.notEqual(markers[0], markers[2]);
  for (const secret of [key, 'network-digest', ...markers]) assert.ok(!JSON.stringify(room.events).includes(secret));
  await send({ type: 'identify', key: crypto.randomUUID(), archive: true });
  assert.equal((await send({ type: 'delete', id: current.id })).type, 'error');
  room.wake();
  assert.deepEqual(await send({ type: 'identify', key, archive: true }), identity);
  assert.equal((await send({ type: 'delete', id: current.id })).type, 'delete');
  room.close();
  t.mock.timers.tick(7 * DAY);
  await room.fire();
  assert.equal(room.alarm, null);
  assert.equal(room.values.get('expires'), null);
  assert.equal(room.sql.exec('SELECT COUNT(*) AS n FROM safety').one().n, 0);
  assert.deepEqual(historyPage(room.sql, Date.now()).messages.map(m => m.text), ['같은 날', '다음 날']);
});
