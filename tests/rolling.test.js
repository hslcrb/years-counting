import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { digest, meshApi } from '../mesh/edge.js'

const hooks = registerHooks({
  resolve(specifier, context, resolve) {
    if (specifier !== 'cloudflare:workers') return resolve(specifier, context)
    const base = 'export class DurableObject {constructor(ctx){this.ctx=ctx}} export class WorkerEntrypoint extends DurableObject {}'
    return {url:'data:text/javascript,' + encodeURIComponent(base), shortCircuit:true}
  },
})
const { rollingRequest, RollingBoard } = await import('../worker/rolling.js')
const { RollingDirectory } = await import('../worker/index.js')
hooks.deregister()

const origin = 'https://newyear.rhee.life'
const note = (seat = 0) => ({
  key: crypto.randomUUID(), sheet:1, seat, text:'새해에는\n우리 더 자주 만나요.', from:'별', color:'mint',
})
const token = actor => actor.repeat(43)
function instance(t, seed) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec('PRAGMA foreign_keys=ON')
  seed?.(db)
  const events = []
  const context = {
    getWebSockets() { return [{ send:event => events.push(event) }] },
    storage:{
      sql:{exec(sql, ...args) {
        if (sql.includes('CREATE TABLE')) return db.exec(sql)
        const data = db.prepare(sql).all(...args)
        return { one: () => data[0], toArray: () => data }
      }},
      transactionSync(action) {
        db.exec('BEGIN')
        try {
          const result = action()
          db.exec('COMMIT')
          return result
        } catch (err) {
          db.exec('ROLLBACK')
          throw err
        }
      },
    },
  }
  return { events, db, board: new RollingBoard(context), wake() { this.board = new RollingBoard(context) } }
}

const common = 'new-year-2027'
const freshPaper = () => ({ title: '우리 반 새해', key: crypto.randomUUID() })
function setup(t, seedPublic) {
  // A separate SQLite database and set of subscribers for each named Durable Object.
  const states = new Map()
  function state(name = common) {
    if (!states.has(name)) states.set(name, instance(t, name === common ? seedPublic : null))
    return states.get(name)
  }
  const ctx = { exports: { RollingBoard: { getByName: name => state(name).board } } }
  const revoked = new Set()
  const env = { MAIL:{async perform(credential, action) {
    assert.equal(action.op, 'status')
    if (revoked.has(credential)) return null
    if (action.expected !== undefined && action.expected !== await digest('revision/' + credential)) return null
    return {subject:await digest(credential)}
  }} }
  async function call(actor, method = 'GET', path = '', data, headers = {}) {
    const auth = actor ? {
      Cookie:'__Host-202627=' + token(actor), 'X-Mesh-Revision':await digest('revision/' + token(actor)),
    } : {}
    const request = new Request(origin + '/api/rolling' + path, {
      method, headers:{Origin:origin, 'Content-Type':'application/json', ...auth, ...headers},
      duplex: 'half',
      body: data instanceof ReadableStream || data instanceof Uint8Array || typeof data === 'string'
        ? data : JSON.stringify(data),
    })
    return rollingRequest(request, env, ctx)
  }
  return {
    states, state, events: state().events, call, post:(actor, data) => call(actor, 'POST','',data),
    overview: () => new RollingDirectory(ctx).overview(),
    wake() { for (const slot of states.values()) slot.wake() },
    revoke(actor) { revoked.add(token(actor)) },
    sheet: async path => (await call(null, 'GET', path)).json(),
  }
}

test('public sheets survive a new object and never disclose identity, key, nonce, or ownership', async t => {
  const {events, wake, sheet, post, call} = setup(t)
  assert.deepEqual(await sheet(), {sheet:1, last:1, notes:[]})
  const data = note(4)
  const result = await post('a', data)
  assert.equal(result.status, 201)
  const {id} = await result.json()
  assert.deepEqual(await (await post('a', data)).json(), {id})
  assert.deepEqual(events, ['refresh'])
  assert.equal((await post('b', note(4))).status, 409)
  wake()
  const get = await call(null)
  assert.equal(get.headers.get('Cache-Control'), 'private, no-store')
  const {notes} = await get.json()
  assert.equal(notes.length, 1)
  assert.deepEqual(Object.keys(notes[0]).sort(), ['color','created','from','id','seat','text'])
  assert.equal(notes[0].id, id)
  assert.equal(notes[0].text, data.text)
  assert.deepEqual((await (await call('b','GET','/mine')).json()).notes, [])
  assert.equal((await (await call('a','GET','/mine')).json()).notes[0].id, id)
  assert.equal((await call('b','DELETE','/'+id)).status, 404)
  assert.equal((await call('a','DELETE','/'+id)).status, 200)
  assert.deepEqual((await sheet()).notes, [])
  assert.deepEqual(events, ['refresh', 'refresh'])
})

test('only a current application session can write or delete from its own origin', async t => {
  const { call } = setup(t)
  assert.equal((await call(null,'POST','',note())).status, 401)
  assert.equal((await call(null,'GET','/mine')).status, 401)
  assert.equal((await call('a','POST','',note(),{Origin:'https://other.test'})).status, 403)
  assert.equal((await call('a','GET','',undefined,{'Sec-Fetch-Site':'cross-site'})).status, 403)
  for (const revision of ['',token('z')]) {
    assert.equal((await call('a','POST','',note(),{'X-Mesh-Revision':revision})).status, 401)
  }
  assert.equal((await call('a','POST','',note(),{'Content-Type':'text/plain'})).status,415)
  assert.equal((await call('a','GET','/live',undefined,{Origin:'https://other.test',Upgrade:'websocket'})).status,403)
  assert.equal((await call('a','GET','/live')).status,426)
})

test('reject forged fields, unsafe controls, abuse, oversize chunks, invalid page numbers and seat indices', async t => {
  const { post, call } = setup(t)
  for (const bad of [
    {owner:'spoof'}, {text:''}, {text:'\u202etest'}, {text:'<a href="">링크</a>'},
    {text:'\u0000'}, {from:'첫\n둘'}, {from:'죽여버린다'}, {from:'\n '}, {color:'invalid'},
    {seat:12}, {seat:-1}, {seat:2.5}, {sheet:0}, {sheet:Number.MAX_SAFE_INTEGER + 1}, {key:'invalid'},
  ]) assert.equal((await post('a',{...note(),...bad})).status, 400)
  for (const query of ['?sheet=0','?sheet=1&sheet=1','?sheet=1e2','?wrong=0']) {
    assert.equal((await call(null,'GET',query)).status,400)
  }
  assert.equal((await post('a','x'.repeat(96 * 1024 + 1))).status,413)
  assert.equal((await post('a',{...note(),sheet:5000})).status,409)
  assert.equal((await post('a',{...note(),sheet:2})).status,409)
})

test('publishing and reporting have separate limits, hiding needs three distinct accounts, original owner can erase', async t => {
  const { sheet, post, call, events } = setup(t)
  const {id} = await (await post('a',note())).json()
  const report = actor => call(actor,'POST','/'+id+'/report')
  assert.equal((await report('a')).status, 404)
  for (const actor of ['b','b','c']) assert.equal((await report(actor)).status, 200)
  assert.equal((await sheet()).notes.length, 1)
  assert.equal((await report('d')).status,200)
  assert.deepEqual(events, ['refresh','refresh'])
  assert.equal((await sheet()).notes.length, 0)
  const privateList = await (await call('a','GET','/mine')).json()
  assert.equal(privateList.notes[0].hidden, 1)
  assert.equal((await post('b',note())).status,201)
  assert.equal((await call('a','DELETE','/'+id)).status,200)
  assert.equal((await sheet()).notes.length,1)
})

test('countdown sign-in returns only to the paper and does not accept arbitrary destinations', async () => {
  const env = { MAIL: {exchange: async () => token('a')} }
  const api = (path, cookie = '') => meshApi(new Request(origin + '/api/mesh/' + path, {headers:{cookie}}), env, 'countdown')
  for (const target of ['https://example.test/', '/rolling/', 'rolling&check=1', 'rolling&return=rolling'])
    assert.equal((await api('login?return=' + target)).status, 400)
  for (const silent of [false, true]) {
    const start = await api('login?return=rolling' + (silent ? '&prompt=none' : ''))
    const to = new URL(start.headers.get('location'))
    assert.equal(to.origin,'https://adieu2026.rhee.life')
    assert.equal(to.searchParams.get('app'), 'countdown')
    assert.equal(to.searchParams.get('prompt'), silent ? 'none' : 'login')
    const cookie = start.headers.get('set-cookie').split(';')[0]
    assert.match(cookie, /^__Host-202627-rolling-flow=/)
    const callback = 'callback?state=' + to.searchParams.get('state')
    assert.equal((await api(callback + '&error=login_required')).status, 403)
    const guest = await api(callback + '&error=login_required', cookie)
    assert.equal(guest.headers.get('location'), '/rolling/?mesh=guest')
    const member = await api(callback + '&code=' + token('c'), cookie)
    assert.equal(member.headers.get('location'), '/rolling/?mesh=ready')
    assert.match(member.headers.get('set-cookie'), /__Host-202627=a{43}; Path=\/; Secure; HttpOnly/)
  }
})

const asJson = async (request, status = 200) => {
  const response = await request
  assert.equal(response.status, status)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  return response.json()
}

test('the style migration preserves legacy text, account ownership and sheets beyond the old cap', async t => {
  const owner = await digest('rolling/2027/' + await digest(token('a')))
  const id = crypto.randomUUID()
  const { post, sheet, call, wake } = setup(t, db => {
    db.exec(`CREATE TABLE notes (
      id TEXT PRIMARY KEY, owner TEXT, nonce TEXT, sheet INTEGER, seat INTEGER, body TEXT,
      author TEXT, color TEXT, created INTEGER, hidden INTEGER DEFAULT 0, UNIQUE(owner, nonce)
    )`)
    db.prepare("INSERT INTO notes VALUES (?,?,?,4096,0,'기존 쪽지','겨울','sky',20,0)")
      .run(id, owner, crypto.randomUUID())
  })
  assert.deepEqual((await sheet()).notes, [{ id, seat: 0, text: '기존 쪽지', from: '겨울', color: 'sky', created: 20 }])
  assert.equal((await asJson(call('a'))).notes[0].mine, true)
  assert.equal('mine' in (await asJson(call('b'))).notes[0], false)
  for (let i = 1; i < 12; i++) await asJson(post('a', { ...note(i), sheet: 4096 }), 201)
  await asJson(post('a', { ...note(), sheet: 4097, font: 'serif' }), 201)
  wake()
  assert.equal((await sheet()).sheet, 4097)
  assert.equal((await sheet('?sheet=4096')).notes[0].id, id)
  assert.equal((await call('a', 'DELETE', '/' + id)).status, 200)
})

test('96 KiB is a byte boundary even with undeclared streamed chunks or an inaccurate header', async t => {
  const { call, post, sheet } = setup(t)
  const long = '가을에도\n'.repeat(1000) + '끝'
  const raw = JSON.stringify({ ...note(), text: long })
  const limit = 96 * 1024
  const bytes = new TextEncoder().encode(raw + ' '.repeat(limit - Buffer.byteLength(raw)))
  assert.equal(bytes.length, limit)
  function chunks(extra) {
    return new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, 101))
        controller.enqueue(bytes.slice(101))
        if (extra) controller.enqueue(Uint8Array.of(32))
        controller.close()
      },
    })
  }
  assert.equal((await call('a', 'POST', '', note(), { 'Content-Length': String(limit + 1) })).status, 413)
  assert.equal((await call('a', 'POST', '', chunks(true), { 'Content-Length': '10' })).status, 413)
  assert.equal((await post('a', chunks(true))).status, 413)
  assert.equal((await post('a', Uint8Array.of(0xff))).status, 400)
  assert.equal((await post('a', chunks(false))).status, 201)
  assert.equal((await sheet()).notes[0].text, long)
})

test('round-trips mixed handwriting and long text, ink alone, and every font without leaking keys', async t => {
  const { post, sheet, call, state, wake } = setup(t)
  const strokes = [[0, 0, 0, 0, 1000, 1000], [4, 2, 750, 890]]
  const long = '늘 행복하자 😊\n'.repeat(80) + '새해 복 많이 받아'
  const { id } = await asJson(post('a', { ...note(), font: 'round', ink: strokes, text: long }), 201)
  const maxPoints = [[0, 1, ...Array(8000).fill(500)]]
  await asJson(post('a', { ...note(1), font: 'sans', text: '', ink: maxPoints }), 201)
  await asJson(post('b', { ...note(2), font: 'serif', ink: [] }), 201)
  await asJson(post('a', { ...note(3), font: 'ink', ink: Array(150).fill(strokes[1]) }), 201)
  wake()
  const { notes } = await sheet()
  assert.deepEqual(notes.map(n => n.font), ['round', 'sans', 'serif', undefined])
  assert.deepEqual(notes[0].ink, strokes)
  assert.equal(notes[0].text, long)
  assert.equal(notes[1].text, '')
  assert.deepEqual(notes[1].ink, maxPoints)
  assert.equal(notes[3].ink.length, 150)
  assert.equal('ink' in notes[2], false)
  assert.deepEqual(Object.keys(notes[0]).sort(), ['color','created','font','from','id','ink','seat','text'])
  const mine = await asJson(call('a', 'GET', '/mine'))
  assert.deepEqual(mine.notes.find(n => n.id === id).ink, strokes)
  assert.equal((await call('a', 'DELETE', '/' + id)).status, 200)
  assert.equal(state().db.prepare('SELECT 1 FROM paper_style WHERE id=?').get(id), undefined)
})

test('the server accepts only finite normalized ink strokes and allowlisted fonts', async t => {
  const { post, events } = setup(t)
  for (const ink of [
    null, 'image/svg+xml', {}, [null], [[]], [[0, 1, 3]], [[1, 2, 3, 4, 5]],
    [[5, 0, 1, 2]], [[0, 3, 1, 2]], [[0, 1, -1, 0]], [[0, 1, 0, 1001]],
    [[0, 1, 1.5, 0]], [[0, 0, '3', 4]], [[0, 0, null, 4]],
    Array(151).fill([0, 2, 1, 2]), [[0, 0, ...Array(8000).fill(0)], [4, 2, 3, 4]],
  ]) assert.equal((await post('a', { ...note(), ink })).status, 400)
  for (const font of [null, 'cursive', 'url(http://example.test)', {}, ['round']])
    assert.equal((await post('a', { ...note(), font })).status, 400)
  assert.equal((await post('a', { ...note(), text: '', ink: [] })).status, 400)
  assert.equal((await post('a', { ...note(), text: '<a>', ink: [[0, 1, 1, 2]] })).status, 400)
  assert.deepEqual(events, [])
})

test('one account can fill successive sheets and paginate its own notes over edits and tied clocks', async t => {
  const { post, call, overview, sheet, events } = setup(t)
  t.mock.method(Date, 'now', () => 1720000000000)
  const ids = []
  for (let i = 0; i < 25; i++) {
    const body = { ...note(i % 12), sheet: 1 + Math.floor(i / 12) }
    const result = await asJson(post('a', body), 201)
    ids.unshift(result.id)
    if (i === 11) {
      assert.deepEqual(await asJson(post('a', body)), result)
      assert.deepEqual(await overview(), { version: 1, publicSheets: 2, latestCount: 0, capacity: 12 })
      assert.deepEqual(await sheet(), { sheet: 2, last: 2, notes: [] })
    }
  }
  assert.equal(events.length, 25)
  assert.deepEqual(await overview(), { version: 1, publicSheets: 3, latestCount: 1, capacity: 12 })
  assert.equal((await sheet('?sheet=1')).notes.length, 12)
  const mine = (query = '') => asJson(call('a', 'GET', '/mine' + query))
  const first = await mine()
  assert.deepEqual(first.notes.map(n => n.id), ids.slice(0, 12))
  assert.ok(first.next > 0)
  await asJson(call('a', 'DELETE', '/' + ids[11]))
  await asJson(post('a', { ...note(1), sheet: 3 }), 201)
  await asJson(post('b', { ...note(2), sheet: 3 }), 201)
  const second = await mine('?before=' + first.next)
  const last = await mine('?before=' + second.next)
  assert.deepEqual([...second.notes, ...last.notes].map(n => n.id), ids.slice(12))
  assert.equal(last.next, null)
  for (const value of ['0','-1','1e3','1&before=2','01','1.5','9007199254740992']) {
    for (const path of ['/mine','/boards'])
      assert.equal((await call('a', 'GET', path + '?before=' + value)).status, 400)
  }
})

test('the burst limit expires, while saved notes remain available', async t => {
  const { post, sheet } = setup(t)
  let now = 1720000000000
  t.mock.method(Date, 'now', () => now)
  for (let i = 0; i < 60; i++)
    await asJson(post('a', { ...note(i % 12), sheet: 1 + Math.floor(i / 12) }), 201)
  const next = { ...note(), sheet: 6 }
  assert.equal((await post('a', next)).status, 429)
  now += 60001
  await asJson(post('a', next), 201)
  assert.equal((await sheet('?sheet=1')).notes.length, 12)
})

test('creating boards is idempotent per account; the directory paginates memberships without codes', async t => {
  const { call, wake } = setup(t)
  const create = (actor, data) => asJson(call(actor, 'POST', '/boards', data))
  const data = freshPaper()
  const created = await create('a', data)
  assert.deepEqual(Object.keys(created).sort(), ['code', 'id', 'owner', 'title'])
  assert.equal(created.title, data.title)
  assert.equal(created.owner, true)
  assert.match(created.code, /^[A-HJ-NP-Z2-9]{16}$/)
  assert.deepEqual(await create('a', data), created)
  const separate = await create('b', data)
  assert.notEqual(separate.id, created.id)
  assert.notEqual(separate.code, created.code)
  const ids = [created.id]
  for (let n = 1; n <= 24; n++) ids.unshift((await create('a', freshPaper())).id)
  wake()
  const first = await asJson(call('a', 'GET', '/boards'))
  assert.equal(first.papers.length, 24)
  assert.ok(first.next > 0)
  const last = await asJson(call('a', 'GET', '/boards?before=' + first.next))
  assert.equal(last.next, null)
  const all = [...first.papers, ...last.papers]
  assert.deepEqual(all.map(p => p.id), ids)
  for (const item of all) assert.deepEqual(Object.keys(item).sort(), ['id', 'owner', 'title'])
  assert.deepEqual(await asJson(call('c', 'GET', '/boards')), { papers: [], next: null })
})

test('board creation and joining require same-origin authentication and valid bounded inputs', async t => {
  const { call } = setup(t)
  const code = 'ABCD2345EFGH6789'
  for (const [path, body] of [['/boards', freshPaper()], ['/join', {code}]]) {
    assert.equal((await call(null, 'POST', path, body)).status, 401)
    assert.equal((await call('b', 'POST', path, body, {'X-Mesh-Revision': token('z')})).status, 401)
    assert.equal((await call('b', 'POST', path, body, { Origin: 'https://other.test' })).status, 403)
    assert.equal((await call('b', 'POST', path + '?code=' + code, body)).status, 400)
    assert.equal((await call('b', 'POST', path, ' '.repeat(1025))).status, 413)
    assert.equal((await call('b', 'POST', path, { ...body, owner: true })).status, 400)
  }
  assert.equal((await call(null, 'GET', '/boards')).status, 401)
  assert.equal((await call('b', 'GET', '/join')).status, 405)
  for (const title of [null, '', 'x'.repeat(41), '첫\n둘', '<b>이름</b>', '죽여버린다'])
    assert.equal((await call('b', 'POST', '/boards', { ...freshPaper(), title })).status, 400)
  for (const bad of ['', '1'.repeat(16), 'I'.repeat(16), 'o'.repeat(16), code + 'A', '#join=' + code, null])
    assert.equal((await call('b', 'POST', '/join', { code: bad })).status, 400)
  assert.equal((await call('b', 'POST', '/join', { code })).status, 404)
})

test('only members see a private paper; codes stay with the creator and rotate without ejecting members', async t => {
  const { call, overview, events, state, states, wake } = setup(t)
  const created = await asJson(call('a', 'POST', '/boards', freshPaper()))
  const path = '/boards/' + created.id
  const join = (actor, code) => call(actor, 'POST', '/join', { code })
  const fresh = { ...note(2), text: '친구들만 읽는 글', font: 'round', ink: [[4, 0, 500, 400]] }
  const read = actor => asJson(call(actor, 'GET', path))
  for (const [method, tail, body] of [
    ['GET', ''], ['GET', '/mine'], ['POST', '', fresh], ['POST', '/invite'], ['DELETE', '/' + crypto.randomUUID()],
  ]) {
    assert.equal((await call(null, method, path + tail, body)).status, 401)
    assert.equal((await call('b', method, path + tail, body)).status, 404)
  }
  const internal = 'friends/' + created.id
  assert.equal(states.has(internal), false)
  const typed = created.code.toLowerCase().match(/.{4}/g).join(' - ')
  const friend = await asJson(join('b', typed))
  const summary = { id: created.id, title: created.title, owner: false }
  assert.deepEqual(friend, summary)
  assert.deepEqual(await asJson(join('b', created.code)), friend)
  assert.deepEqual(await asJson(call('b', 'GET', '/boards')), { papers: [summary], next: null })
  assert.equal((await call('b', 'POST', path + '/invite')).status, 404)
  const { id } = await asJson(call('b', 'POST', path, fresh), 201)
  assert.deepEqual(state(internal).events, ['refresh'])
  assert.deepEqual(events, [])
  assert.deepEqual(await overview(), { version: 1, publicSheets: 1, latestCount: 0, capacity: 12 })
  assert.deepEqual((await asJson(call(null))).notes, [])
  assert.deepEqual((await asJson(call('b', 'GET', '/mine'))).notes, [])
  assert.equal((await asJson(call('b', 'GET', path + '/mine'))).notes[0].id, id)
  assert.equal((await call('a', 'DELETE', path + '/' + id)).status, 404)
  const oldView = await read('b')
  assert.deepEqual(oldView.paper, summary)
  assert.equal(oldView.notes[0].mine, true)
  assert.deepEqual((await read('a')).paper, created)
  const second = await asJson(call('a', 'POST', '/boards', freshPaper()))
  assert.deepEqual((await asJson(call('a', 'GET', '/boards/' + second.id))).notes, [])
  assert.equal((await call('b', 'GET', '/boards/' + second.id)).status, 404)
  const rotated = await asJson(call('a', 'POST', path + '/invite'))
  assert.notEqual(rotated.code, created.code)
  assert.equal(rotated.id, created.id)
  wake()
  assert.equal((await join('c', created.code)).status, 404)
  assert.deepEqual(await asJson(join('c', rotated.code)), summary)
  assert.deepEqual(await read('b'), oldView)
  const now = await read('c')
  assert.deepEqual(now.paper, summary)
  assert.equal('mine' in now.notes[0], false)
  assert.deepEqual(now.notes[0].ink, fresh.ink)
  assert.equal(now.notes[0].text, fresh.text)
  assert.equal((await call('b', 'DELETE', path + '/' + id)).status, 200)
  assert.deepEqual((await read('c')).notes, [])
})

test('private live sockets use the current member session, never a board ID alone', async t => {
  const { call, revoke, state, states } = setup(t)
  const { id, code } = await asJson(call('a', 'POST', '/boards', freshPaper()))
  const path = '/boards/' + id + '/live'
  const live = (actor, headers = {}, suffix = '') =>
    call(actor, 'GET', path + suffix, undefined, { Upgrade: 'websocket', 'X-Mesh-Revision': '', ...headers })
  assert.equal((await live(null)).status, 401)
  assert.equal((await live('b')).status, 404)
  assert.equal((await live('a', { Origin: 'https://other.test' })).status, 403)
  assert.equal((await live('a', {}, '?code=' + code)).status, 403)
  assert.equal(states.has('friends/' + id), false)
  await asJson(call('b', 'POST', '/join', { code }))
  // Node does not implement Cloudflare's 101 WebSocketPair response. Capture the handoff.
  const fetch = t.mock.method(state('friends/' + id).board, 'fetch', () => new Response(null, { status: 204 }))
  assert.equal((await live('b')).status, 204)
  const forwarded = fetch.mock.calls[0].arguments[0]
  assert.deepEqual([...forwarded.headers.keys()].sort(), ['upgrade', 'x-reader'])
  assert.match(forwarded.headers.get('X-Reader'), /^[\w-]{43}$/)
  revoke('b')
  assert.equal((await live('b')).status, 401)
  assert.equal(fetch.mock.callCount(), 1)
})

test('an invalid invite can be retried only within the per-account burst window', async t => {
  const { call } = setup(t)
  let now = 1720000000000
  t.mock.method(Date, 'now', () => now)
  const miss = actor => call(actor, 'POST', '/join', { code: 'ABCD2345EFGH6789' })
  for (let n = 0; n < 30; ++n) assert.equal((await miss('a')).status, 404)
  assert.equal((await miss('a')).status, 429)
  assert.equal((await miss('b')).status, 404)
  now += 60001
  assert.equal((await miss('a')).status, 404)
})
