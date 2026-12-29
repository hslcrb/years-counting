import { ask, readItem, inbox, forget } from '/human-inbox.js'

const $ = selector => document.querySelector(selector)
let mode, timer, toastTimer
const error = $('#error')
function notify(message) {
  clearTimeout(toastTimer)
  $('#toast').textContent = message
  toastTimer = setTimeout(() => { $('#toast').textContent = '' }, 2900)
}

async function request(path, payload = {}, key, method = 'POST') {
  const response = await fetch('/api/human/' + path, {
    method, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: key ? { Authorization: 'Bearer ' + key } : { 'Content-Type': 'application/json' },
    body: key ? undefined : JSON.stringify(payload),
  })
  const data = await response.json()
  if (!response.ok) throw Object.assign(new Error(data.message), { status: response.status })
  return data
}

function describe(e) {
  if (e instanceof TypeError || e instanceof DOMException || e instanceof SyntaxError) {
    return '연결을 확인한 뒤 다시 시도해 주세요.'
  }
  return e.message
}

function composer(form, send) {
  const input = form.querySelector('textarea')
  const count = form.querySelector('.count')
  const submit = form.querySelector('button')
  let waiting = false, locked = false
  function update() {
    const length = [...input.value.trim()].length
    count.textContent = length + ' / 300'
    count.classList.toggle('over', length > 300)
    input.readOnly = waiting || locked
    submit.disabled = input.readOnly || length === 0 || length > 300
    input.style.height = 'auto'
    if (input.scrollHeight) input.style.height = input.scrollHeight + 'px'
  }
  input.addEventListener('input', update)
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault()
      if (!submit.disabled) form.requestSubmit()
    }
  })
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (submit.disabled) return
    error.textContent = ''
    waiting = true
    update()
    try {
      await send(input.value.trim())
      input.value = ''
    } catch (e) {
      if (!form.closest('section').hidden) error.textContent = describe(e)
    } finally {
      waiting = false
      update()
    }
  })
  return {
    fill(text) {
      if (waiting && text) return
      input.value = text
      update()
      if (text) input.focus()
    },
    lock(value) { locked = value; update() },
    update,
  }
}

const question = composer($('#question-form'), async text => {
  await ask(text)
  notify('질문을 보냈어요.')
  page = 0
  if (mode === 'ask') location.hash = 'inbox'
  else if (mode === 'inbox') showInbox()
})
for (const choice of document.querySelectorAll('.examples button')) {
  choice.onclick = () => question.fill(choice.dataset.text)
}

let job, claiming = false, sending = false, deadline, clock
const reply = composer($('#reply-form'), text => finish('answer', text))
const remaining = $('#remaining')
const skip = $('#skip')
const report = $('#report')
function queue(message = '새 질문이 오면 자동으로 보여드릴게요.') {
  $('#answer-title').textContent = '누군가의 질문을 기다려요'
  $('#queue').textContent = message
  $('#task').hidden = true
  $('#wait').hidden = false
  $('#retry').hidden = true
  $('#incoming').textContent = ''
  document.body.classList.remove('has-task')
  clearInterval(clock)
  job = null
  reply.fill('')
}

function expire() {
  clearInterval(clock)
  job = null
  reply.lock(true)
  report.disabled = true
  remaining.textContent = '마감'
  $('#queue').textContent = '답장 시간이 끝났어요. 다음 질문을 받으면 작성한 글이 지워져요.'
}

function tick() {
  const left = Math.ceil((deadline - Date.now()) / 1000)
  remaining.classList.toggle('low', left <= 30)
  if (left > 0) remaining.textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')
  else if (!sending) expire()
}

function showJob(data) {
  job = data.job
  deadline = Date.now() + job.expires - data.now
  $('#answer-title').textContent = '답장을 써 볼까요?'
  $('#queue').textContent = '작성 시간은 3분이에요. 답장은 질문한 사람에게만 보여요.'
  $('#wait').hidden = true
  $('#incoming').textContent = job.question
  $('#task').hidden = false
  document.body.classList.add('has-task')
  reply.fill('')
  skip.disabled = report.disabled = false
  reply.lock(false)
  clock = setInterval(tick, 500)
  tick()
}

async function claim() {
  if (mode !== 'answer' || claiming || job || sending || !$('#task').hidden || document.hidden) return
  clearTimeout(timer)
  claiming = true
  $('#retry').hidden = true
  error.textContent = ''
  try {
    let data = await request('claim')
    if (data.first) data = await request('claim')
    if (mode !== 'answer' || document.hidden) {
      if (data.job) release(data.job)
      return
    }
    if (data.first) {
      $('#queue').textContent = '질문을 받으려면 이 사이트의 쿠키를 허용해 주세요.'
      $('#retry').hidden = false
    } else if (data.job) showJob(data)
    else {
      queue()
      timer = setTimeout(claim, 5000 + Math.random() * 2000)
    }
  } catch (e) {
    if (mode !== 'answer') return
    queue(describe(e))
    $('#retry').hidden = false
    if (e.status !== 403) timer = setTimeout(claim, e.status === 429 ? 60000 : 12000)
  } finally { claiming = false }
}

async function finish(action, answer) {
  if (sending || !job) return
  sending = true
  const current = job
  skip.disabled = report.disabled = true
  reply.lock(true)
  error.textContent = ''
  try {
    await request(action, { lease: current.lease, answer })
    if (action === 'answer') notify('답장을 보냈어요.')
    if (action === 'report') notify('질문을 신고하고 숨겼어요.')
    if (job === current) queue()
  } catch (e) {
    if (job === current) {
      if (e.status === 409) expire()
      else {
        reply.lock(false)
        report.disabled = false
      }
      skip.disabled = false
      error.textContent = describe(e)
    }
    throw e
  } finally {
    sending = false
    if (mode === 'answer' && $('#task').hidden) {
      queue()
      timer = setTimeout(claim, 500)
    }
  }
}

function release(current) {
  request('skip', { lease: current.lease }).catch(() => { /* The lease expires in 3 minutes. */ })
}
$('#retry').onclick = claim
skip.onclick = () => {
  if (!job) { queue(); claim() }
  else finish('skip').catch(() => {})
}
report.onclick = () => {
  if (confirm('이 질문을 신고하고 다음 질문으로 넘어갈까요?')) finish('report').catch(() => {})
}

const PAGE_SIZE = 6
const letters = $('#letters')
const format = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})
let page = 0, revision = 0
function element(tag, text) {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}

function ownerAction(receipt, type) {
  const remove = type === 'delete'
  const local = type === 'forget'
  const button = element('button', remove ? '삭제' : local ? '목록에서 지우기' : '답장 신고')
  button.onclick = async () => {
    const prompt = remove ? '질문과 답장을 서버에서 영구 삭제할까요?' :
      local ? '이 브라우저의 보관 키를 지울까요? 이후에는 다시 열 수 없어요.' :
      '이 답장을 신고할까요? 신고하면 다시 볼 수 없어요.'
    if (!confirm(prompt)) return
    button.disabled = true
    try {
      if (!local) await request('questions/' + receipt.id + (remove ? '' : '/report'),
        null, receipt.key, remove ? 'DELETE' : 'POST')
      if (remove || local) forget(receipt.id)
      notify(remove ? '삭제했어요.' : local ? '목록에서 지웠어요.' : '신고한 답장을 숨겼어요.')
      if (mode === 'inbox') showInbox()
    } catch (e) {
      button.disabled = false
      notify(describe(e))
    }
  }
  return button
}

function renderLetter(node, receipt, data) {
  const top = element('div', '')
  const time = element('time', format.format(data.created))
  time.dateTime = new Date(data.created).toISOString()
  top.append(time)
  if (data.answer) top.append(ownerAction(receipt, 'report'))
  top.append(ownerAction(receipt, 'delete'))
  const note = data.reported ? '신고한 답장이에요.' : data.blocked ? '신고가 접수되어 전달이 중단됐어요.' : '답장을 기다리고 있어요.'
  const answer = element('p', data.answer ? '답장 · ' + data.answer : note)
  if (!data.answer) answer.className = 'pending'
  node.replaceChildren(top, element('p', data.question), answer)
}

function showInbox() {
  clearTimeout(timer)
  const version = ++revision
  const list = inbox()
  const pages = Math.ceil(list.length / PAGE_SIZE)
  page = Math.max(0, Math.min(page, pages - 1))
  $('#empty').hidden = list.length > 0
  $('.pagination').hidden = pages <= 1
  $('#prev-page').disabled = page === 0
  $('#next-page').disabled = page >= pages - 1
  $('#page').textContent = (page + 1) + ' / ' + pages
  letters.replaceChildren()
  const entries = list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(receipt => {
    const node = element('article', '불러오는 중…')
    node.setAttribute('aria-live', 'polite')
    letters.append(node)
    return { receipt, node }
  })
  async function refresh() {
    if (document.hidden) return
    let delay = 10000
    await Promise.all(entries.filter(entry => !entry.done).map(async entry => {
      const { receipt, node } = entry
      try {
        const data = await readItem(receipt)
        if (revision !== version) return
        entry.done = !!(data.answered || data.reported || data.blocked)
        if (!entry.rendered || entry.done) renderLetter(node, receipt, data)
        entry.rendered = true
      } catch (e) {
        if (revision !== version) return
        entry.rendered = false
        node.replaceChildren(element('p', describe(e)))
        if (e.status === 404) {
          entry.done = true
          node.append(ownerAction(receipt, 'forget'))
        }
        if (e.status === 429) delay = 60000
      }
    }))
    if (revision === version && entries.some(entry => !entry.done)) timer = setTimeout(refresh, delay)
  }
  refresh()
}

$('#prev-page').onclick = () => { page--; showInbox() }
$('#next-page').onclick = () => { page++; showInbox() }
window.addEventListener('storage', event => {
  if (mode === 'inbox' && (!event.key || event.key.startsWith('one-reply:'))) showInbox()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(timer)
  else if (mode === 'inbox') showInbox()
  else if (mode === 'answer') job ? tick() : claim()
})

function route() {
  const target = location.hash.slice(1)
  const next = ['inbox', 'answer'].includes(target) ? target : 'ask'
  if (next === mode) return
  clearTimeout(timer)
  revision++
  if (mode === 'answer') {
    if (job && !sending) release(job)
    queue()
  }
  mode = next
  document.body.dataset.mode = mode
  for (const section of document.querySelectorAll('main section')) section.hidden = section.id !== mode
  for (const link of document.querySelectorAll('header a')) {
    if (link.hash === '#' + mode) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  letters.replaceChildren()
  error.textContent = ''
  if (mode === 'answer') claim()
  if (mode === 'inbox') showInbox()
  if (mode === 'ask') question.update()
  window.scrollTo(0, 0)
}
window.addEventListener('hashchange', route)
route()
