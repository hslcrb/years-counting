import { chatText, isId } from './room.js'
import { isAbusive } from './moderation.js'
import { network } from './network.js'

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'none'; sandbox" }
const fail = (status, message = '요청을 확인해 주세요.') => Response.json({message}, {status,headers})
const missing = () => fail(503, '개발자 우편함에 연결할 수 없어요. 잠시 후 다시 시도하세요.')
const cursor = value => typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(+value)

async function read(request) {
  if (!request.body) return
  let size = 0
  const chunks = []
  for await (const chunk of request.body) {
    size += chunk.byteLength
    if (size > 4096) return
    chunks.push(chunk)
  }
  try { return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await new Blob(chunks).arrayBuffer())) }
  catch { return null }
}

// The service name, methods and origin are constants. Do not forward client
// headers, request cookies, room identifiers, metadata or arbitrary paths.
export async function askedRequest(request, env, ctx) {
  const url = new URL(request.url)
  const path = url.pathname.slice('/api/asked'.length)
  if (!['/questions','/board','/support'].includes(path)) return fail(404)
  const reading = path === '/board'
  if (request.method !== (reading ? 'GET' : 'POST')) return fail(405)
  if (request.headers.get('Sec-Fetch-Site') && request.headers.get('Sec-Fetch-Site') !== 'same-origin') return fail(403)
  const target = new URL(path, 'https://asked.internal')
  let options, payload
  if (reading) {
    if (url.search) {
      const before = url.searchParams.get('before')
      if (url.searchParams.size !== 1 || !cursor(before)) return fail(400)
      target.searchParams.set('before',before)
    }
    options = { method:'GET' }
  } else {
    if (url.search || request.headers.get('Origin') !== url.origin) return fail(403)
    const bot = request.cf?.botManagement
    if (bot?.verifiedBot || bot?.score === 1) return fail(403, '자동 전송은 사용할 수 없어요.')
    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return fail(415)
    payload = await read(request)
    if (!isId(payload?.id) || Object.keys(payload).length !== 2) return fail(400)
    const question = chatText(payload.question, false)
    if (!question) return fail(400, '내용은 1~300자로 입력해 주세요.')
    // A private complaint may quote material prohibited on the public board.
    if (path === '/questions' && isAbusive(question)) return fail(422, '비방이나 위협 표현을 수정해 주세요.')
    const bytes = new TextEncoder().encode(path + ':' + network(request))
    const tag = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
    const gate = ctx.exports.CountdownRoom.getByName('mail:' + btoa(String.fromCharCode(...tag)))
    if (!await gate.allowCreate()) return fail(429, '잠시 후 다시 시도하세요. 분당 5건까지 보낼 수 있어요.')
    options = { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({id:payload.id,question}) }
  }
  try {
    const response = await env.ASKED.fetch(new Request(target, { ...options, redirect:'manual' }))
    if (!response.ok) {
      if (response.status === 409) return fail(409, '이미 처리된 요청이에요.')
      if (response.status === 400) return fail(400)
      return missing()
    }
    const data = await response.json()
    if (!reading) {
      if (!data.ok || data.id !== payload.id) return missing()
      return Response.json({id:data.id,ok:true}, {status:response.status,headers})
    }
    if (!Array.isArray(data.items) || data.items.length > 20 || !(data.next === null || cursor(data.next))) return missing()
    const items = data.items.map(({id, kind, question, body, created}) => {
      if (!isId(id) || !['answer','notice'].includes(kind) || typeof body !== 'string' ||
          typeof question !== 'string' || !Number.isSafeInteger(created)) throw new Error()
      return { id,kind,question:kind === 'answer' ? question : '',body,created }
    })
    return Response.json({items,next:data.next}, {headers})
  } catch { return missing() }
}
