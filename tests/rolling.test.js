import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { digest, meshApi } from '../mesh/edge.js'

const hooks = registerHooks({
  resolve(specifier, context, resolve) {
    if (specifier !== 'cloudflare:workers') return resolve(specifier, context)
    const base = 'export class DurableObject {constructor(ctx){this.ctx=ctx}}'
    return {url:'data:text/javascript,' + encodeURIComponent(base), shortCircuit:true}
  },
})
const { rollingRequest, RollingBoard } = await import('../worker/rolling.js')
hooks.deregister()

const origin = 'https://newyear.rhee.life'
const note = (seat = 0) => ({
  key: crypto.randomUUID(), sheet:1, seat, text:'새해에는\n우리 더 자주 만나요.', from:'별', color:'mint',
})
const token = actor => actor.repeat(43)
function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec('PRAGMA foreign_keys=ON')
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
  let board = new RollingBoard(context)
  const ctx = { exports:{RollingBoard:{ getByName:name => name === 'new-year-2027' && board }} }
  const env = { MAIL:{async perform(credential, action) {
    assert.equal(action.op, 'status')
    if (action.expected !== await digest('revision/' + credential)) return null
    return {subject:await digest(credential)}
  }} }
  async function call(actor, method = 'GET', path = '', data, headers = {}) {
    const auth = actor ? {
      Cookie:'__Host-202627=' + token(actor), 'X-Mesh-Revision':await digest('revision/' + token(actor)),
    } : {}
    const request = new Request(origin + '/api/rolling' + path, {
      method, headers:{Origin:origin, 'Content-Type':'application/json', ...auth, ...headers},
      body: typeof data === 'string' ? data : JSON.stringify(data),
    })
    return rollingRequest(request, env, ctx)
  }
  return {
    events, call, post:(actor, data) => call(actor, 'POST','',data),
    wake() {board = new RollingBoard(context)},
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
    {owner:'spoof'}, {text:'😃'.repeat(81)}, {text:'\u202etest'}, {text:'<a href="">링크</a>'},
    {text:'첫\n둘\n셋\n넷\n다섯\n여섯\n일곱'}, {from:'죽여버린다'}, {from:'\n '}, {color:'invalid'},
    {seat:12}, {seat:-1}, {seat:2.5}, {sheet:0}, {sheet:5000}, {key:'invalid'},
  ]) assert.equal((await post('a',{...note(),...bad})).status, 400)
  for (const query of ['?sheet=0','?sheet=1&sheet=1','?sheet=1e2','?wrong=0']) {
    assert.equal((await call(null,'GET',query)).status,400)
  }
  assert.equal((await post('a','x'.repeat(4097))).status,413)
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

test('a full sheet opens the next one, resubmission does not duplicate a note', async t => {
  const { post, sheet } = setup(t)
  for (let i=0; i<6; ++i) assert.equal((await post('a',note(i))).status,201)
  assert.equal((await post('a',note(6))).status,429)
  for (let i=6; i<12; ++i) assert.equal((await post('b',note(i))).status,201)
  assert.deepEqual(await sheet(), {sheet:2, last:2, notes:[]})
  const next = {...note(2), sheet:2}
  assert.equal((await post('c',next)).status,201)
  assert.equal((await post('c',next)).status,200)
  assert.equal((await sheet()).notes.length,1)
  assert.equal((await sheet('?sheet=1')).notes.length,12)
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
