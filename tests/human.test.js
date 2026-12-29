import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const hooks = registerHooks({
  resolve(specifier, context, resolve) {
    if (specifier === 'cloudflare:workers') return {
      url: 'data:text/javascript,export class DurableObject {}', shortCircuit: true,
    };
    return resolve(specifier, context);
  },
});
const { HumanExchange, humanRequest } = await import('../worker/human.js');
hooks.deregister();

const origin = 'https://newyear.test';
const uuid = () => crypto.randomUUID();
const make = (question = '새해에 이루고 싶은 일이 뭐예요?') => ({ id: uuid(), key: uuid(), question });
const auth = key => ({ Authorization: 'Bearer ' + key });

function room(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON');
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
    kv: { get: key => values.get(key), put: (key, value) => values.set(key, value) },
    getAlarm: async () => alarm, setAlarm: async next => { alarm = next; },
    transactionSync(callback) {
      db.exec('BEGIN');
      try {
        const response = callback();
        db.exec('COMMIT');
        return response;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  let store = new HumanExchange({ storage });
  const ctx = { exports: { HumanExchange: { getByName: name => name === 'v1' && store } } };
  function visitor(network = '192.0.2.1') {
    let cookie;
    async function send(path, body, headers, method = 'POST') {
      const req = new Request(origin + '/api/human/' + path, {
        method, headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': network,
          ...(cookie ? { Cookie: cookie } : {}), ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
      const res = await humanRequest(req, ctx);
      cookie = res.headers.get('Set-Cookie')?.split(';')[0] ?? cookie;
      assert.match(res.headers.get('Cache-Control'), /no-store/);
      return res;
    }
    return {
      send,
      async claim() {
        let data = await (await send('claim', {})).json();
        if (data.first) data = await (await send('claim', {})).json();
        return data.job;
      },
      read: ({ id, key }) => send('questions/' + id, undefined, auth(key), 'GET'),
      remove: ({ id, key }) => send('questions/' + id, undefined, auth(key), 'DELETE'),
      answer: ({ lease }, answer = '나만의 정원 만들기!') => send('answer', { lease, answer }),
      get cookie() { return cookie; },
    };
  }
  return { db, visitor, restart() { store = new HumanExchange({ storage }); }, alarm: () => store.alarm() };
}

test('one lease, one human answer, no answer to self, owner-only lookup survives a restart', async t => {
  const { visitor, restart, db, alarm } = room(t);
  const owner = visitor(), one = visitor(), two = visitor();
  const question = make();
  const res = await owner.send('questions', question);
  assert.equal(res.status, 201);
  const issued = res.headers.get('Set-Cookie');
  assert.match(issued, /HttpOnly/);
  assert.match(issued, /SameSite=Strict/);
  assert.match(issued, /Secure/);
  assert.match(issued, /Path=\/api\/human\//);
  assert.equal(await owner.claim(), null);
  const [x, y] = await Promise.all([one.claim(), two.claim()]);
  assert.equal([x,y].filter(Boolean).length, 1);
  const job = x || y;
  const winner = x ? one : two;
  assert.deepEqual(Object.keys(job).sort(), ['expires', 'lease', 'question']);
  assert.deepEqual(await winner.claim(), job);
  assert.equal((await owner.answer(job)).status, 409);
  const attempts = await Promise.all([winner.answer(job, '첫 답'), winner.answer(job, '다른 답')]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
  assert.equal(await one.claim(), null);
  assert.equal(await two.claim(), null);
  assert.equal((await winner.read({ ...question, key: uuid() })).status, 404);
  assert.equal((await winner.remove({ ...question, key: uuid() })).status, 404);
  restart();
  await alarm();
  const answer = await (await owner.read(question)).json();
  assert.match(answer.answer, /^(첫 답|다른 답)$/);
  assert.equal(answer.question, question.question);
  assert.ok(answer.answered >= answer.created);
  assert.equal(answer.owner, undefined);
  const stored = db.prepare('SELECT * FROM letters').get();
  assert.equal(stored.sender, null);
  for (const value of [question.key, owner.cookie.split('=')[1], winner.cookie.split('=')[1], '192.0.2.1']) {
    assert.equal(JSON.stringify(stored).includes(value), false);
  }
  assert.equal((await owner.send('questions/' + question.id + '/report', undefined, auth(question.key))).status, 200);
  const hidden = await (await owner.read(question)).json();
  assert.equal(hidden.answer, null);
  assert.equal(hidden.reported, true);
  assert.equal(await winner.claim(), null);
  assert.equal((await owner.remove(question)).status, 200);
  assert.equal((await owner.read(question)).status, 404);
  assert.equal((await owner.send('questions', question)).status, 409);
});

test('expiry, skip and deletion all invalidate stale reply forms', async t => {
  const { visitor, db } = room(t);
  const a = visitor(), b = visitor(), c = visitor(), d = visitor();
  const initial = make();
  assert.equal((await a.send('questions', initial)).status, 201);
  const expired = await b.claim();
  db.exec('UPDATE leases SET expires = 1');
  const active = await c.claim();
  assert.notEqual(expired.lease, active.lease);
  assert.equal((await b.answer(expired)).status, 409);
  assert.equal((await c.send('skip', { lease: active.lease })).status, 200);
  assert.equal(await c.claim(), null);
  assert.equal((await c.answer(active)).status, 409);
  const next = await d.claim();
  assert.equal(next.question, initial.question);
  assert.equal((await a.remove(initial)).status, 200);
  assert.equal((await d.answer(next)).status, 409);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM leases').get().n, 0);
});

test('three independent reports stop public selection, hostile text and cross-site posts are blocked', async t => {
  const { visitor, db } = room(t);
  const owner = visitor();
  const q = make();
  for (const invalid of [' ', '너는 쓰레기', 'x'.repeat(301), '내 번호는 010-1111-2222', 'https://example.org']) {
    assert.equal((await owner.send('questions', make(invalid))).status, 422);
  }
  assert.equal((await owner.send('questions', q, { Origin: 'https://elsewhere.test' })).status, 403);
  assert.equal((await owner.send('questions', q, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await owner.send('questions', 'x'.repeat(5000))).status, 413);
  assert.equal((await owner.send('questions', { ...q, answer: '주입' })).status, 400);
  assert.equal((await owner.send('questions', q)).status, 201);
  assert.equal((await owner.send('questions', q)).status, 200);
  assert.equal((await owner.send('questions', { ...q, question: '고친 질문' })).status, 409);
  const ips = ['2001:db8::1', '2001:db8::2', '192.0.2.4', '192.0.2.5'];
  for (const ip of ips) {
    const user = visitor(ip);
    const job = await user.claim();
    assert.equal(job.question, q.question);
    assert.equal((await user.send('report', { lease: job.lease })).status, 200);
  }
  assert.equal((await (await owner.read(q)).json()).blocked, true);
  assert.equal(await visitor().claim(), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM votes').get().n, 0);
});

test('one network cannot bypass quotas by rotating cookies, rate cleanup never purges content', async t => {
  const { visitor, db, restart, alarm } = room(t);
  for (let i = 0; i < 8; i++) assert.equal((await visitor().send('questions', make())).status, 201);
  restart();
  assert.equal((await visitor().send('questions', make())).status, 429);
  db.exec('UPDATE budgets SET expires = 0; UPDATE letters SET created = 0');
  await alarm();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM budgets').get().n, 0);
  assert.equal((await visitor().send('questions', make())).status, 201);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM letters').get().n, 9);
});
