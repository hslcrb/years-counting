// Run after building both sibling repositories. No network or production API.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'

const root = resolve(process.argv[2] || '../asked-github-mys')
const { Miniflare, convertV4MiniflareOptions } = createRequire(root + '/package.json')('miniflare')
const code = randomUUID()
const runtime = { modules: true, compatibilityDate: '2026-12-17' }
const sqlite = className => ({ className, useSQLite: true })
const worker = new Miniflare(convertV4MiniflareOptions({
  workers: [
    { ...runtime, name: 'client', serviceBindings: { NY: 'years-counting', ADMIN: 'asked-mys' },
      script: `export default {fetch(req, env) {
        const url = new URL(req.url)
        const headers = new Headers(req.headers)
        headers.set('Origin', headers.get('Test-Origin') || url.origin)
        return (url.host === 'admin.test' ? env.ADMIN : env.NY).fetch(new Request(req, {headers}))
      }}` },
    { ...runtime, name: 'years-counting', scriptPath: '.cloudflare/output/v1/workers/default/bundle/index.js',
      durableObjects: { ROOM: sqlite('CountdownRoom'), LOOK: sqlite('PresetGallery'), HUMAN: sqlite('HumanExchange') },
      serviceBindings: { ASKED: { name: 'asked-mys', entrypoint: 'NewyearBridge' } } },
    { ...runtime, name: 'asked-mys', script: readFileSync(root + '/dist/worker.js','utf8'), compatibilityFlags: ['nodejs_compat'],
      durableObjects: { ASKED_STORE: sqlite('AskedStore') }, kvNamespaces: ['CACHE_KV'],
      bindings: { APP_ORIGIN: 'https://admin.test', SESSION_SECRET: randomUUID(), BOOTSTRAP_SETUP_CODE: code,
        ALLOWED_OWNER_EMAILS: 'owner@example.invalid' } },
  ],
}))

try {
  const page = await worker.getWorker('client')
  const post = (body, extra={}) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) })
  const api = (path, init) => page.fetch('https://clock.test/api/asked/' + path, init)
  const question = { id: randomUUID(), question: '새해에 함께 볼 수 있나요?' }
  const rights = { id: randomUUID(), question: '권리 요청 테스트' }
  assert.equal((await api('questions', post(question, { 'Test-Origin': 'https://elsewhere.test' }))).status, 403)
  assert.equal((await api('questions', post({ ...question, owner: true }))).status, 400)
  assert.equal((await api('board?before=-3')).status, 400)
  assert.equal((await api('notice', post(question))).status, 404)
  assert.equal((await api('questions', post(question))).status, 201)
  assert.equal((await api('questions', post(question))).status, 200)
  assert.equal((await api('support', post(rights))).status, 201)
  const board = async () => (await api('board')).json()
  assert.deepEqual(await board(), { items: [], next: null })
  const base = 'https://admin.test/api/admin/'
  const login = await page.fetch(base + 'auth/bootstrap', post({code}))
  assert.equal(login.status, 200)
  const Cookie = login.headers.get('set-cookie').split(';')[0]
  const publish = (path, body) => page.fetch(base + 'newyear/' + path, post(body, {Cookie}))
  const answer = { id: question.id, body: '네!\n카운트다운 아래로 내려 보세요.' }
  assert.equal((await publish('answer', { ...answer, id: rights.id })).status, 409)
  assert.equal((await publish('answer', answer)).status, 201)
  assert.equal((await publish('notice', { id: randomUUID(), body: '방송 공지' })).status, 201)
  const { items } = await board()
  assert.deepEqual(items.map(item => item.kind), ['notice', 'answer'])
  assert.equal(items[1].question, question.question)
  assert.equal(items[1].body, answer.body)
  assert.ok(!JSON.stringify(items).includes(rights.question))
  for (const status of [200,200,200,429]) assert.equal((await api('questions', post(question))).status, status)
  console.log('Two Worker builds passed the inbox, origin, limits, publication and private support checks.')
} finally {
  await worker.dispose()
}
