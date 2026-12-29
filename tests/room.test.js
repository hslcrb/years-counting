import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  HOUR, MINUTE, anonymousUser, chatText, consume, createTables, historyPage,
  identify, isId, loadMedia, newVideo, playback, remove, resolveMedia, save, trim,
} from '../worker/room.js';

// Run the same parameterized statements against SQLite, without starting a Worker.
function database(t, fresh = true) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...values) {
      if (query.includes('CREATE TABLE')) return db.exec(query);
      const rows = db.prepare(query).all(...values);
      return { toArray: () => rows, one: () => rows[0] };
    },
  };
  if (fresh) createTables(sql);
  return sql;
}

const history = (sql, now) => historyPage(sql, now).messages;
const author = anonymousUser();
function write(sql, at, image = false, temporary = false) {
  const message = { id: crypto.randomUUID(), author, text: '새해 복 많이 받으세요!', at, image };
  if (temporary) message.expires = at + HOUR;
  save(sql, message, image ? { mime: 'image/png', bytes: Uint8Array.of(1, 2, 3) } : null);
  return message;
}
const imageCount = sql => sql.exec('SELECT COUNT(*) AS n FROM shared_media').one().n;

test('room and video IDs cannot be paths, arrays or untrusted URLs', () => {
  const id = crypto.randomUUID();
  assert.equal(isId(id), true);
  for (const value of ['public', id + '/', id.toUpperCase(), [id], null]) assert.equal(isId(value), false);
  for (const value of [null, ['abcdefghijk'], 'abc', 'abcdefghij/', 'abcdefghijk?', 'https://youtu.be/abcdefghijk']) {
    assert.equal(newVideo(value, 0), null);
  }
});

test('playback only updates the current video and uses the server timestamp', () => {
  const videoId = 'abcd-EF_123';
  const video = newVideo(videoId, 12);
  assert.deepEqual(video, { videoId, playing: false, position: 0, updatedAt: 12 });
  const update = { videoId, playing: true, position: 0.25, updatedAt: 700 };
  assert.deepEqual(playback(video, update, 50), { ...update, updatedAt: 50 });
  for (const changes of [
    { videoId: undefined }, { videoId: 'abcdefghijk' }, { playing: 1 },
    { position: '1' }, { position: -1 }, { position: Infinity }, { position: 1e200 },
  ]) {
    assert.equal(playback(video, { ...update, ...changes }, 55), null);
  }
});

test('text limit counts Unicode code points and permits image-only messages', () => {
  const text = '🎉'.repeat(300);
  assert.equal(chatText(text, false), text);
  assert.equal(chatText('  한글 👋  ', false), '한글 👋');
  assert.equal(chatText(' ', true), '');
  for (const value of [null, ['text'], ' ', text + 'x', '가'.repeat(301), '\u202espoof', '\ud800']) {
    assert.equal(chatText(value, false), null);
  }
});

test('only the author or the host can delete, including stored bytes', t => {
  const sql = database(t);
  const a = write(sql, 30, true);
  const b = write(sql, 31, true);
  assert.equal(imageCount(sql), 2);
  const guest = { self: anonymousUser(), host: false };
  assert.equal(remove(sql, a.id, guest), false);
  assert.deepEqual(history(sql, 50), [a, b]);
  assert.equal(remove(sql, a.id, { self: author, host: false }), true);
  assert.equal(remove(sql, b.id, { ...guest, host: true }), true);
  assert.equal(imageCount(sql), 0);
  assert.deepEqual(history(sql, 50), []);
});

test('the same tab can delete after rejoining without exposing a reusable ID', async t => {
  const sql = database(t);
  const key = crypto.randomUUID();
  const room = crypto.randomUUID();
  const first = await identify(room, key);
  assert.ok(isId(first.id));
  assert.match(first.name, /^[가-힣]{2}\d{4}$/);
  assert.equal(await identify(room, [key]), null);
  assert.equal(await identify(room, 'bad'), null);
  const id = crypto.randomUUID();
  save(sql, { id, author: first, text: '안녕', at: 10, image: false });
  assert.equal(JSON.stringify(history(sql, 11)).includes(key), false);
  for (const self of [await identify(room, first.id), await identify('public', key)]) {
    assert.equal(remove(sql, id, { self, host: false }), false);
  }
  const reconnect = await identify(room, key);
  assert.deepEqual(reconnect, first);
  assert.equal(remove(sql, id, { self: reconnect, host: false }), true);
});

test('legacy expiry excludes stale records before the alarm and removes bytes atomically', t => {
  const sql = database(t);
  const old = write(sql, 20, true, true);
  const recent = write(sql, 21);
  assert.deepEqual(history(sql, HOUR + 20), [recent]);
  assert.deepEqual(trim(sql, HOUR + 20).map(row => row.id), [old.id]);
  assert.equal(imageCount(sql), 0);
  assert.deepEqual(trim(sql, HOUR + 20), []);
});

test('legacy window keeps the last 80 messages in arrival order, even with tied times', t => {
  const sql = database(t);
  const messages = Array.from({ length: 96 }, () => write(sql, 10, false, true));
  trim(sql, 10);
  const first = historyPage(sql, 10);
  const rest = historyPage(sql, 10, first.next);
  assert.deepEqual([...rest.messages, ...first.messages], messages.slice(-80));
});

test('the thirteenth legacy image evicts the oldest legacy image and preserves other messages', t => {
  const sql = database(t);
  const first = write(sql, 10);
  const images = Array.from({ length: 13 }, () => write(sql, 11, true, true));
  trim(sql, 11);
  assert.equal(imageCount(sql), 12);
  assert.deepEqual(history(sql, 11), [first, ...images.slice(-12)]);
});

test('per-client limits are independent by action and reset after one minute', t => {
  const sql = database(t);
  for (let i = 0; i < 5; i++) assert.equal(consume(sql, 'a', 'image', 1), true);
  assert.equal(consume(sql, 'a', 'image', MINUTE), false);
  assert.equal(consume(sql, 'b', 'image', MINUTE), true);
  assert.equal(consume(sql, 'a', 'chat', MINUTE), true);
  assert.equal(consume(sql, 'a', 'image', MINUTE + 1), true);
});

test('one file serves multiple posts and is collected only after its last active reference', t => {
  const sql = database(t);
  const first = { id: crypto.randomUUID(), author, text: '', at: 100, expires: 100 + HOUR, image: true };
  const file = { bytes: Uint8Array.of(1, 2, 3), mime: 'image/gif', fingerprint: 'identical' };
  save(sql, first, file);
  const match = resolveMedia(sql, null, 'identical', 101);
  assert.equal(match.id, first.id);
  assert.equal(resolveMedia(database(t), first.id, null, 101), undefined);
  const repost = { ...first, id: crypto.randomUUID(), mediaId: match.id, at: 130, expires: 130 + HOUR };
  save(sql, repost);
  assert.equal(imageCount(sql), 1);
  assert.equal(sql.exec('SELECT COUNT(*) AS n FROM media_refs').one().n, 2);
  assert.deepEqual(loadMedia(sql, repost.id, 131).bytes, file.bytes);
  assert.equal(remove(sql, first.id, { self: author, host: false }), true);
  assert.equal(imageCount(sql), 1);
  assert.equal(resolveMedia(sql, first.id, null, HOUR + 129).id, first.id);
  assert.deepEqual(loadMedia(sql, first.id, HOUR + 129).bytes, file.bytes);
  assert.equal(resolveMedia(sql, first.id, null, HOUR + 130), undefined);
  assert.equal(loadMedia(sql, first.id, HOUR + 130), undefined);
  trim(sql, HOUR + 130);
  assert.equal(imageCount(sql), 0);
});

test('v1 chat upgrades keep old media paths valid, including across repeated wake-ups', t => {
  const sql = database(t, false);
  sql.exec('CREATE TABLE messages (id TEXT PRIMARY KEY, author TEXT, sent INTEGER, image INTEGER, content TEXT)');
  sql.exec('CREATE TABLE media (id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, mime TEXT, bytes BLOB)');
  const row = { id: crypto.randomUUID(), author, at: 1, image: true, text: '' };
  sql.exec('INSERT INTO messages VALUES (?, ?, ?, ?, ?)', row.id, author.id, 1, 1, JSON.stringify(row));
  const bytes = Uint8Array.of(9, 12);
  sql.exec('INSERT INTO media VALUES (?, ?, ?)', row.id, 'image/gif', bytes);
  createTables(sql);
  createTables(sql);
  assert.deepEqual(history(sql, 2), [{ ...row, expires: row.at + HOUR }]);
  assert.deepEqual(loadMedia(sql, row.id, 2).bytes, bytes);
  assert.equal(imageCount(sql), 1);
  assert.ok(remove(sql, row.id, { self: author, host: false }));
  assert.equal(imageCount(sql), 0);
});
