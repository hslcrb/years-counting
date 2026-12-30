import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const { Miniflare, convertV4MiniflareOptions } = createRequire(import.meta.url)('miniflare')
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const config = JSON.parse(read('bank/wrangler.jsonc'))
const compatibilityDate = '2026-12-17'
const base = 'https://countdown.invalid/api/playlist'
const tracks = [1,2,3,4,5,6,7,17,18,19,20,71].map(id => ({
  id, title:'테스트 ' + id, artist:'가상', aliases:['검색'], duration:90.5, cue:14,
  album:'시험 음반', art:'/art/' + id + '.jpg', artKind:'album', wave:Array(80).fill(0), originalName:'do-not-send', source:'https://private.invalid/'
}))
const size = 73_001
const partBytes = 1_048_576
const sizes = Array(71).fill(size)
sizes[6] = 0 // bad or stale manifest entry
sizes[16] = 18 * partBytes + 992_113
sizes[17] = 2 * partBytes + 8_191
sizes[18] = 3 * partBytes
sizes[19] = 19 * partBytes
const expected = (offset, length) => Uint8Array.from({length}, (_,i) => ((offset+i) * 7 + 19) % 251)
const bytes = expected(0,size)
const assets = `
  const sizes = ${JSON.stringify(sizes)}
  const partBytes = ${partBytes}
  const calls = []
  export default {
    fetch(req) {
      const url = new URL(req.url)
      if (url.pathname === '/requests') return Response.json(calls.splice(0))
      calls.push(url.pathname)
      if (req.method !== 'GET' || url.origin !== 'https://assets.internal' || url.search ||
          req.headers.has('cookie') || req.headers.has('authorization') || req.headers.has('referer') ||
          req.headers.has('range') || req.headers.has('x-private')) return new Response(null,{status:403})
      const headers = {
        'Content-Type':'application/octet-stream', 'Content-Disposition':'attachment; filename=do-not-send',
        'Set-Cookie':'do-not-send=1', 'X-Private':'do-not-send',
        'Link':'<https://private.invalid/>', 'Access-Control-Allow-Origin':'*'
      }
      if(url.pathname==='/1/text.json')return new Response(JSON.stringify([[3.5,'caption']]),{headers})
      const [,idString,file] = url.pathname.split('/')
      const id = Number(idString)
      const part = parseInt(file,10)
      const offset = partBytes * part
      const length = Math.min(partBytes,sizes[id-1]-offset)
      if (!Number.isInteger(id) || length<=0 || url.pathname !== '/'+id+'/'+part+'.bin' || id===5)
        return new Response(null,{status:404})
      if (id===4) return Response.redirect('https://private.invalid/',302)
      if (id===6) return new Response(new Uint8Array(1), {headers})
      const bytes = new Uint8Array(length)
      for(let i=0;i<length;i++) bytes[i] = ((offset+i)*7+19)%251
      if(id!==2 && id!==17) return new Response(bytes,{headers})
      let pos = 0
      return new Response(new ReadableStream({
        pull(c) {
          if(pos>=bytes.length) return c.close()
          c.enqueue(bytes.subarray(pos,pos+4096))
          pos += 4096
        }
      }), {headers}) // deliberately omit Content-Length
    }
  }
`
let outbound = 0
const isolated = { compatibilityDate, outboundService(){ outbound++; throw Error('Unexpected outbound fetch') } }
const module = (path, contents) => ({ type:'ESModule', path, contents })
const runtime = new Miniflare(convertV4MiniflareOptions({
  cf:false,
  workers:[
    {
      ...isolated, name:'app',
      modules:[
        module('main.mjs', "import {playlistRequest} from './playlist.js'; export default {fetch:playlistRequest}"),
        module('playlist.js', read('worker/playlist.js')),
        module('playlist-catalog.js', 'export const tracks=' + JSON.stringify(tracks))
      ],
      serviceBindings:{MUSIC:{name:'bank',entrypoint:'AudioBank'}}
    },
    { ...isolated, name:'bank', script:read('bank/worker.mjs'), modules:true, bindings:{SIZES:sizes}, serviceBindings:{ASSETS:'files'} },
    { ...isolated, name:'files', script:assets, modules:true }
  ]
}))
after(async () => { await runtime.dispose(); assert.equal(outbound,0) })
async function requests(){
  const files = await runtime.getWorker('files')
  return (await files.fetch('https://assets.internal/requests')).json()
}
const send = (path = '',headers = {},method = 'GET') =>
  runtime.dispatchFetch(base + path,{method,headers:{'Sec-Fetch-Site':'same-origin',...headers},redirect:'manual'})

test('the private bank has no HTTP entry and only the application has the named RPC binding', async () => {
  assert.equal(config.name,'years-counting-soundbank')
  assert.equal(config.workers_dev,false)
  assert.equal(config.preview_urls,false)
  assert.deepEqual(config.routes,[])
  assert.equal(config.assets.run_worker_first,true)
  assert.equal(config.assets.directory,'./media')
  assert.equal(config.assets.binding,'ASSETS')
  assert.match(read('.gitignore'),/^\/bank\/media\/$/m)
  assert.match(read('cloudflare.config.ts'),/MUSIC: bindings\.worker\(\{ worker: 'years-counting-soundbank', exportName: 'AudioBank' \}\)/)
  const bank = await runtime.getWorker('bank')
  const response = await bank.fetch('https://unrouted.invalid/1/0.bin')
  assert.equal(response.status,404)
})

test('metadata is allowlisted and time is an uncached integer without cookies', async () => {
  const catalog = await send()
  assert.equal(catalog.status,200)
  assert.deepEqual(await catalog.json(), {tracks:tracks.map(({originalName,source,...data})=>data)})
  const response = await send('/time')
  assert.equal(response.status,200)
  assert.match(response.headers.get('Cache-Control'),/no-store/)
  assert.equal(response.headers.has('Set-Cookie'),false)
  assert.equal(response.headers.get('Cross-Origin-Resource-Policy'),'same-origin')
  const time = await response.json()
  assert.deepEqual(Object.keys(time),['nowMs'])
  assert.ok(Number.isSafeInteger(time.nowMs) && time.nowMs > 0)
})

test('only same-app GET/HEAD with catalog IDs and no query or redirect',async()=>{
  for(const path of ['/0','/-1','/01','/72','/9','/1/','/1.m4a','/1%2fm','/1%2e','/1/2']) {
    assert.equal((await send(path)).status,404,path)
  }
  for(const path of ['', '/time', '/1']) {
    assert.equal((await send(path,{},'POST')).status,405)
    assert.equal((await send(path,{'Sec-Fetch-Site':'cross-site'})).status,403)
    assert.equal((await send(path,{'Sec-Fetch-Site':'same-site'})).status,403)
    assert.equal((await send(path,{'Sec-Fetch-Dest':'document'})).status,403)
    assert.equal((await send(path,{Origin:'https://other.invalid'})).status,403)
    assert.equal((await send(path,{Referer:'https://other.invalid/'})).status,403)
    assert.equal((await send(path+'?download=1')).status,400)
  }
  assert.equal((await send('/5')).status,404)
  assert.equal((await send('/4')).status,503)
  assert.equal((await send('/6',{Range:'bytes=3-4'})).status,503)
})

async function verify(id,range,first,last,head=false) {
  const size = sizes[id-1]
  const headers = {
    'Sec-Fetch-Dest':'audio', Origin:'https://countdown.invalid', Referer:'https://countdown.invalid/',
    Cookie:'fake=1', Authorization:'fake', 'X-Private':'fake'
  }
  if(range)headers.Range=range
  const r = await send('/'+id,headers,head?'HEAD':'GET')
  assert.equal(r.status,range?206:200)
  assert.equal(r.headers.get('Accept-Ranges'),'bytes')
  assert.equal(r.headers.get('Content-Type'),'audio/mp4')
  assert.equal(r.headers.get('Content-Length'),String(last-first+1))
  assert.equal(r.headers.get('Content-Range'),range?'bytes '+first+'-'+last+'/'+size:null)
  assert.equal(r.headers.get('Cross-Origin-Resource-Policy'),'same-origin')
  for(const key of ['Location','Link','Content-Disposition','Set-Cookie','X-Private','Access-Control-Allow-Origin']) {
    assert.equal(r.headers.get(key),null)
  }
  const data = new Uint8Array(await r.arrayBuffer())
  assert.equal(data.length,head?0:last-first+1)
  assert.deepEqual(data,head?new Uint8Array():expected(first,last-first+1))
}

test('full reads, HEAD and partial responses carry only selected headers and exact lengths',async()=>{
  await verify(1,null,0,size-1)
  await verify(71,null,0,size-1,true)
  await verify(3,'bytes=4-18',4,18)
  await verify(3,'bytes=4-18',4,18,true)
})

test('native media clients can omit Fetch Metadata but cross-origin hints still reject requests',async()=>{
  const options = {headers:{Range:'bytes=0-1'}}
  const native = await runtime.dispatchFetch(base+'/1',options)
  assert.equal(native.status,206)
  assert.deepEqual(new Uint8Array(await native.arrayBuffer()),bytes.slice(0,2))
  for(const other of [{Origin:'null'}, {Referer:'https://other.invalid/'}, {'Sec-Fetch-Site':'none'}]){
    const request = await runtime.dispatchFetch(base+'/1',{headers:{...options.headers,...other}})
    assert.equal(request.status,403)
  }
})

for(const id of [1,2]) {
  test('Safari probe, single part and suffix without storage range support, variant '+id,async()=>{
    await verify(id,'bytes=0-1',0,1)
    await verify(id,'bytes=4094-65539',4094,65539)
    await verify(id,'bytes=73000-',73000,73000)
    await verify(id,'bytes=-13',size-13,size-1)
    await verify(id,'bytes=-90000',0,size-1)
    await verify(id,'bytes=38-90000',38,size-1,true)
    await verify(id,null,0,size-1,true)
  })
}

test('malformed requests are bounded, unsatisfiable ranges return the true asset size',async()=>{
  for(const range of ['items=1-2','bytes=-','bytes=3-4,7-9','bytes=9007199254740992-','bytes='+'1'.repeat(90)+'-']) {
    const r = await send('/1',{Range:range})
    assert.equal(r.status,416)
    assert.equal(await r.text(),'')
  }
  for(const id of [1,2]) for(const range of ['bytes=80000-','bytes=10-2','bytes=-0']) {
    const r = await send('/'+id,{Range:range})
    assert.equal(r.status,416)
    assert.equal(r.headers.get('Content-Range'),'bytes */'+size)
    assert.equal(await r.text(),'')
  }
})

test('HEAD, malformed and unsatisfiable ranges need only SIZES, including the final ID',async()=>{
  await requests()
  await verify(71,null,0,size-1,true)
  await verify(17,'bytes=-256',sizes[16]-256,sizes[16]-1,true)
  assert.equal((await send('/17',{Range:'bytes=42424242-'})).status,416)
  assert.equal((await send('/17',{Range:'bytes=0-99,200-202'})).status,416)
  assert.equal((await send('/7')).status,503)
  assert.deepEqual(await requests(),[])
})

test('a 256-byte suffix on a 19 MiB file reads exactly its final part, with or without Content-Length',async()=>{
  await requests()
  for(const id of [17,20]) {
    const total=sizes[id-1]
    await verify(id,'bytes=-256',total-256,total-1)
    assert.deepEqual(await requests(),['/'+id+'/18.bin'])
  }
})

test('a partial stream pipes both cut boundaries and one whole interior part in order',async()=>{
  await requests()
  await verify(18,'bytes=1048574-2097153',partBytes-2,2*partBytes+1)
  assert.deepEqual(await requests(),['/18/0.bin','/18/1.bin','/18/2.bin'])
  await verify(18,'bytes=1048576-2097151',partBytes,2*partBytes-1)
  assert.deepEqual(await requests(),['/18/1.bin'])
  await verify(18,'bytes=2097152-',2*partBytes,sizes[17]-1)
  assert.deepEqual(await requests(),['/18/2.bin'])
})

test('whole multipart reads include the last partial or complete part exactly once',async()=>{
  await requests()
  for(const id of [18,19]){
    await verify(id,null,0,sizes[id-1]-1)
    assert.deepEqual(await requests(),[0,1,2].map(part=>'/'+id+'/'+part+'.bin'))
  }
})

test('four concurrent tiny seeks issue exactly four part fetches with no full-file scan',async()=>{
  await requests()
  const ids=[17,18,19,20]
  await Promise.all(ids.map(id=>{
    const first = Math.floor(sizes[id-1]/2) + 3
    return verify(id,'bytes='+first+'-'+(first+255),first,first+255)
  }))
  const expectedPaths=ids.map(id=>'/'+id+'/'+Math.floor((sizes[id-1]/2+3)/partBytes)+'.bin')
  assert.deepEqual((await requests()).sort(),expectedPaths.sort())
})

test('only same-origin numeric caption requests can read the private text binding', async () => {
  await requests()
  const response = await send('/1/captions', {Cookie:'private', Authorization:'private'})
  assert.equal(response.status,200)
  assert.match(response.headers.get('Content-Type'),/^application\/json/)
  assert.equal(response.headers.has('Content-Disposition'),false)
  assert.deepEqual(await response.json(),[[3.5,'caption']])
  assert.equal((await send('/1/captions',{'Sec-Fetch-Site':'cross-site'})).status,403)
  assert.equal((await send('/01/captions')).status,404)
  assert.equal((await send('/1/captions?q=test')).status,400)
  assert.deepEqual(await requests(),['/1/text.json'])
})
