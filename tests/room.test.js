import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  HOUR, MINUTE, anonymousUser, chatText, consume, createTables, history,
  isId, newVideo, playback, remove, save, trim,
} from '../worker/room.js';

// Run the same parameterized statements against SQLite, without starting a Worker.
function database(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...values) {
      if (query.includes('CREATE TABLE')) return db.exec(query);
      const rows = db.prepare(query).all(...values);
      return { toArray: () => rows, one: () => rows[0] };
    },
  };
  createTables(sql);
  return sql;
}

const author = anonymousUser();
function write(sql, at, image = false) {
  const message = { id: crypto.randomUUID(), author, text: '새해 복 많이 받으세요!', at, image };
  save(sql, message, image ? { mime: 'image/png', bytes: Uint8Array.of(1, 2, 3) } : null);
  return message;
}
const imageCount = sql => sql.exec('SELECT COUNT(*) AS n FROM media').one().n;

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

test('only the same connection or the host can delete, including stored bytes', t => {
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

test('expiry excludes stale records before the alarm and removes bytes atomically', t => {
  const sql = database(t);
  const old = write(sql, 20, true);
  const recent = write(sql, 21);
  assert.deepEqual(history(sql, HOUR + 20), [recent]);
  assert.deepEqual(trim(sql, HOUR + 20).map(row => row.id), [old.id]);
  assert.equal(imageCount(sql), 0);
  assert.deepEqual(trim(sql, HOUR + 20), []);
});

test('history keeps at most 80 messages including 12 images, in arrival order', t => {
  const sql = database(t);
  const messages = Array.from({ length: 96 }, (_, i) => write(sql, 10, i >= 82));
  trim(sql, 10);
  const records = history(sql, 10);
  assert.equal(records.length, 78);
  assert.equal(imageCount(sql), 12);
  assert.deepEqual(records.slice(-12), messages.slice(-12));
  assert.deepEqual(records.slice(0, 2), messages.slice(16, 18));
});

test('per-client limits survive a new connection and reset after one minute', t => {
  const sql = database(t);
  for (let i = 0; i < 5; i++) assert.equal(consume(sql, 'a', 'image', 1), true);
  assert.equal(consume(sql, 'a', 'image', MINUTE), false);
  assert.equal(consume(sql, 'b', 'image', MINUTE), true);
  assert.equal(consume(sql, 'a', 'chat', MINUTE), true);
  assert.equal(consume(sql, 'a', 'image', MINUTE + 1), true);
});
