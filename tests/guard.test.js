import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { compact, isAbusive } from '../worker/moderation.js';
import { HOUR, MINUTE, anonymousUser, consume, createTables, historyPage, pace, report, save, trim } from '../worker/room.js';

const history = (sql, now) => historyPage(sql, now).messages;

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

function photo(sql, at = 0, temporary = false) {
  const message = { id: crypto.randomUUID(), author: anonymousUser(), at, text: '사진', image: true };
  if (temporary) message.expires = at + HOUR;
  save(sql, message, { mime: 'image/png', bytes: Uint8Array.of(0, 1) });
  return message;
}

test('opinions about politics and faith are allowed while direct threats and abuse are filtered', () => {
  for (const text of [
    '종교가 달라도 존중해요', '교인들과 송구영신 예배 중입니다', '정치인은 정책으로 비판받아야 해요',
    '지지하는 정당은 달라도 새해 복 많이 받으세요!', '이 정책에 반대해요', '선거 결과가 실망스러워',
    '바다 쓰레기를 주워요', '시발점을 찾아볼까요', '죽어 가던 꽃이 살아났어요', '행복한 새해 🎉',
  ]) assert.equal(isAbusive(text), false, text);
  for (const text of [
    '너는 쓰레기야', '그 지지자들은 다 벌레다', '교인들은 다 꺼져', '정치인은 전부 개돼지',
    '죽.어.라', '개\u200b새끼', '너 같은 병신', '죽여버릴 거야', 'ＦｕＣＫ ｙｏｕ', 'k i l l yourself',
  ]) assert.equal(isAbusive(text), true, text);
});

test('public sender pace and normalized duplicate checks survive reconnects and minute boundaries', t => {
  const sql = database(t);
  assert.notEqual(compact('😍'), compact('🎁'));
  assert.equal(compact('새 해🎉!!!'), compact('새\u200b해'));
  assert.equal(compact('Ｈi'), compact('HI'));
  assert.equal(compact('\u200b'), '');
  const start = MINUTE - 50;
  assert.equal(pace(sql, 'a', start, 'one', 'picture'), 'ok');
  assert.equal(pace(sql, 'a', start + 10, 'two', null), 'ok');
  assert.equal(pace(sql, 'a', start + 100, 'one', null), 'repeat');
  assert.equal(pace(sql, 'a', start + 500, 'three', null), 'fast');
  assert.equal(pace(sql, 'b', start + 500, 'three', null), 'ok');
  assert.equal(pace(sql, 'a', start + 2010, 'three', null), 'ok');
  assert.equal(pace(sql, 'a', start + 12000, 'one', null), 'ok');
  assert.equal(pace(sql, 'a', start + 29000, 'other', 'picture'), 'repeat');
  assert.equal(pace(sql, 'a', start + 30000, null, 'picture'), 'ok');
});

test('three distinct reporters remove message, votes and media together, even on a migrated room', t => {
  const sql = database(t);
  sql.exec('DROP TABLE reports');
  const { author, id } = photo(sql);
  createTables(sql);
  createTables(sql);
  assert.equal(report(sql, id, author.id, 'self', 1), 'missing');
  assert.equal(report(sql, 'bogus', 'a', 'voter', 1), 'missing');
  assert.equal(report(sql, id, 'a', 'network1', 1), 'hidden');
  assert.equal(report(sql, id, 'b', 'network1', 2), 'hidden');
  assert.equal(report(sql, id, 'b', 'network2', 3), 'hidden');
  assert.equal(sql.exec('SELECT COUNT(*) AS n FROM reports').one().n, 2);
  assert.equal(history(sql, 4).length, 1);
  assert.equal(JSON.stringify(history(sql, 4)).includes('network'), false);
  assert.equal(report(sql, id, 'c', 'network3', 5), 'removed');
  assert.equal(sql.exec('SELECT COUNT(*) AS n FROM reports').one().n, 0);
  assert.equal(sql.exec('SELECT COUNT(*) AS n FROM shared_media').one().n, 0);
  assert.deepEqual(history(sql, 6), []);
});

test('reports expire with their message and new joins never refill a network’s report quota', t => {
  const sql = database(t);
  const { id } = photo(sql, 0, true);
  assert.equal(report(sql, id, 'a', 'network1', 1), 'hidden');
  assert.equal(report(sql, id, 'b', 'network2', HOUR), 'missing');
  trim(sql, HOUR);
  assert.equal(sql.exec('SELECT COUNT(*) AS n FROM reports').one().n, 0);
  for (let i = 0; i < 6; i++) assert.ok(consume(sql, 'a', 'report', 0));
  for (let i = 0; i < 120; i++) assert.ok(consume(sql, 'a', 'publicJoin', 100));
  assert.equal(consume(sql, 'a', 'publicJoin', 100), false);
  assert.equal(consume(sql, 'a', 'report', 100), false);
  assert.ok(consume(sql, 'a', 'report', MINUTE));
});
