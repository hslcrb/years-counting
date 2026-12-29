// Only opaque receipts persist on this device. Text lives in the exchange.
const prefix = 'one-reply:'
const base = '/api/human/questions'
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)

export function inbox() {
  const entries = []
  try {
    for (const name of Object.keys(localStorage)) {
      if (!name.startsWith(prefix)) continue
      let item
      try { item = JSON.parse(localStorage.getItem(name)) } catch { continue }
      if (uuid(item?.id) && uuid(item?.key) && name === prefix + item.id) entries.push(item)
    }
  } catch { /* Read-only browsing still works with storage disabled. */ }
  return entries.sort((a,b) => b.created - a.created).map(({id,key}) => ({id,key}))
}

export function forget(id) {
  if (uuid(id)) localStorage.removeItem(prefix + id)
}

async function request(path, options) {
  const response = await fetch(base + path, { ...options, cache: 'no-store', redirect: 'error',
    referrerPolicy: 'strict-origin', signal: AbortSignal.timeout(12000) })
  const data = await response.json()
  if (!response.ok) throw Object.assign(new Error(data.message || '질문을 확인할 수 없어요.'), {status:response.status})
  return data
}

export async function readItem({id,key}) {
  if (!uuid(id) || !uuid(key)) throw new Error('질문 보관 키를 확인해 주세요.')
  return request('/' + id, { headers: { Authorization: 'Bearer ' + key } })
}

let retry
export async function ask(value) {
  const question = value.trim()
  if (!question || [...question].length > 300) throw new Error('질문은 1~300자로 입력해 주세요.')
  const record = retry?.question === question ? retry.record :
    { id: crypto.randomUUID(), key: crypto.randomUUID(), created: Date.now() }
  const { id, key } = record
  try { localStorage.setItem(prefix + id, JSON.stringify(record)) }
  catch { throw new Error('답을 찾을 키를 저장할 수 없어요. 브라우저 저장 공간을 확인하세요.') }
  try {
    const data = await request('', { method:'POST', headers:{ 'Content-Type':'application/json' },
      body:JSON.stringify({id,key,question}) })
    if (data.id !== id) throw new Error('질문 번호가 올바르지 않아요.')
    retry = null
    return { id, key }
  } catch (error) {
    if (error.status >= 400 && error.status < 500 && retry?.record !== record) {
      forget(id)
      throw error
    }
    retry = { record, question }
    throw new Error('접수 여부를 확인하지 못했어요. 내 질문을 확인하거나 같은 질문으로 다시 시도하세요.')
  }
}
