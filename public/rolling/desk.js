const $ = id => document.getElementById(id)
const desk = $('desk'), form = $('compose'), state = $('state')
const endpoint = '/api/rolling'
const colors = {lemon:'노랑', blush:'살구', sky:'하늘', mint:'민트', lilac:'라일락'}
const turns = [-2.6, 1.6, -.8, 2.7, .9, -2, 1.7, -1.5, 1.2, -2.6, 2, -1]
const when = new Intl.DateTimeFormat('ko-KR', {timeZone:'Asia/Seoul', dateStyle:'medium', timeStyle:'short'})
const reduce = matchMedia('(prefers-reduced-motion:reduce)')
const make = (tag, text) => { const node = document.createElement(tag); node.textContent = text; return node }
const initial = new URL(location.href)
let page = null, data, myNotes = [], revision, authEpoch = 0, readEpoch = 0
let draft, opened, toastTimer, pendingAction = false
let level = 1, drag, navigating = false
const pageParam = Number(initial.searchParams.get('sheet'))
if (Number.isInteger(pageParam) && pageParam > 0 && pageParam <= 4096) page = pageParam
if (initial.searchParams.has('mesh')) {
  try { sessionStorage.setItem('mesh-checked','1') } catch {}
  history.replaceState(null, '', '/rolling/' + location.hash)
  if (initial.searchParams.get('mesh') === 'expired') toast('로그인 시간이 지났어요. 다시 로그인해 주세요.')
}

function toast(message) {
  clearTimeout(toastTimer)
  $('notice').textContent = message
  toastTimer = setTimeout(() => $('notice').textContent = '', 4400)
}

async function api(path, method = 'GET', note, expected) {
  const res = await fetch(path, {
    method, credentials: 'same-origin', redirect: 'error', mode: 'same-origin', cache: 'no-store',
    signal: AbortSignal.timeout(9000),
    headers: { ...(expected ? { 'X-Mesh-Revision': expected } : {}), ...(note ? {'Content-Type':'application/json'} : {}) },
    body: note ? JSON.stringify(note) : undefined,
  })
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}

function showIdentity(value, notes) {
  if (revision !== value) {
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close()
    form.reset()
    $('owned').replaceChildren()
    $('message').textContent = $('signature').textContent = ''
    draft = opened = null
  }
  revision = value
  myNotes = notes
  $('login').hidden = !!value
  $('mine').hidden = !value
}

async function identity() {
  const epoch = ++authEpoch
  try {
    const profile = await api('/api/mesh/session')
    // Use the first-party login flow only once per tab. Keep explicit sheet
    // links and unrelated URL fragments intact, including incoming player state.
    if (epoch === 1 && authEpoch === epoch && profile.enabled && !profile.signedIn &&
        self === top && !initial.search && !location.hash && !document.querySelector('dialog[open]')) {
      try {
        if (!sessionStorage.getItem('mesh-checked')) {
          sessionStorage.setItem('mesh-checked','1')
          location.replace('/api/mesh/login?return=rolling&prompt=none')
          return
        }
      } catch { /* An explicit login remains possible with storage disabled. */ }
    }
    const current = profile.signedIn && profile.revision || null
    const mine = current ? await api(endpoint + '/mine', 'GET', null, current) : {notes:[]}
    if (authEpoch === epoch) showIdentity(current, mine.notes)
  } catch {
    if (authEpoch === epoch) showIdentity(null, [])
  }
}

function draw() {
  const {sheet, notes, last} = data
  page = sheet
  const controls = $('notes')
  const focus = controls.contains(document.activeElement) ? document.activeElement.dataset.seat : undefined
  const seats = new Map(notes.map(note => [note.seat, note]))
  const buttons = turns.map((degrees, seat) => {
    const button = document.createElement('button')
    const note = seats.get(seat)
    button.dataset.seat = seat
    if (note) {
      button.className = 'memo'
      button.style.setProperty('--turn', degrees + 'deg')
      button.dataset.color = note.color
      button.append(make('strong', note.text), make('small', '— ' + note.from))
      button.onclick = () => read(note)
    } else {
      button.setAttribute('aria-label', (seat + 1) + '번째 자리에 쪽지 쓰기')
      if (!notes.length && seat === 1) {
        button.className = 'memo first'
        button.dataset.color = 'lemon'
        button.innerHTML = '<svg aria-hidden="true"><use href="#pen"/></svg><strong>첫 인사 남기기</strong>'
      } else {
        button.className = 'empty'
        button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>'
      }
      button.onclick = () => write(seat)
    }
    return button
  })
  controls.replaceChildren(...buttons)
  if (focus != null) buttons[focus]?.focus({preventScroll:true})
  $('page').textContent = sheet + ' / ' + last
  $('folio').textContent = 'NO. ' + String(sheet).padStart(2,'0')
  $('next').disabled = sheet >= last
  $('previous').disabled = sheet === 1
  $('write').disabled = false
  state.textContent = '쪽지 ' + notes.length + ' / 12'
}

async function load(target = page, jump = false) {
  if (navigating && !jump) return false
  navigating = jump
  const epoch = ++readEpoch
  try {
    const result = await api(endpoint + (target ? '?sheet=' + target : ''))
    if (epoch !== readEpoch) return false
    const changed = !data || JSON.stringify(data) !== JSON.stringify(result)
    data = result
    if (changed || !state.textContent.startsWith('쪽지 ')) draw()
    if (jump) desk.scrollTo(0, 0)
    return true
  } catch {
    if (epoch === readEpoch) state.textContent = '다시 연결 중…'
    return false
  } finally {
    if (epoch === readEpoch) navigating = false
  }
}

function write(seat) {
  if (!revision) return $('access').showModal()
  if (seat === undefined) {
    seat = turns.findIndex((_, i) => !data.notes.some(n => n.seat === i))
    if (seat < 0) {
      if (page >= data.last) return toast('이 종이가 가득 찼어요. 다른 장을 골라 주세요.')
      return load(page + 1, true).then(ok => { if (ok) write() })
    }
  }
  draft = { sheet: page, seat, key: crypto.randomUUID(), revision }
  form.reset()
  form.elements.text.dispatchEvent(new Event('input'))
  $('preview').dataset.color = 'lemon'
  $('editor').querySelector('[role=alert]').textContent = ''
  $('editor').showModal()
  form.elements.text.focus()
}

function owned(note) { return myNotes.some(n => n.id === note.id) }
function read(note) {
  opened = { note, revision }
  $('reading').dataset.color = note.color
  $('message').textContent = note.text
  $('signature').textContent = '— ' + note.from
  $('act').textContent = owned(note) ? '삭제하기' : '신고하기'
  $('reader').querySelector('time').textContent = when.format(note.created)
  $('reader').querySelector('[role=alert]').textContent = ''
  $('reader').showModal()
}

$('mine').onclick = async () => {
  await identity()
  if (!revision) return $('access').showModal()
  const entries = myNotes.map(note => {
    const item = document.createElement('button')
    item.dataset.color = note.color
    item.append(make('small', note.hidden ? '비공개' : note.sheet + '장'), make('span', note.text))
    item.onclick = () => { $('library').close(); read(note) }
    return item
  })
  $('owned').replaceChildren(...(entries.length ? entries : [make('p', '아직 붙인 쪽지가 없어요.')]))
  $('library').showModal()
}

function problem(dialog, error) {
  if (error.message === '401') {
    showIdentity(null, [])
    toast('계정이 바뀌었어요. 다시 로그인해 주세요.')
    return
  }
  const message = {
    400:'쪽지 내용을 확인해 주세요. 본문은 여섯 줄까지 적을 수 있어요.',
    404:'이미 사라진 쪽지예요.',
    409:'다른 사람이 먼저 쓴 자리예요. 다시 누르면 다음 빈자리에 붙여요.',
    429:'한 번에 너무 많은 쪽지를 남겼어요. 잠시 기다리거나 내 쪽지를 정리해 주세요.',
  }[error.message] || '연결이 불안정해요. 다시 시도해 주세요.'
  if (dialog.open) dialog.querySelector('[role=alert]').textContent = message
  else toast(message)
}

form.onsubmit = async event => {
  event.preventDefault()
  if (pendingAction || !draft) return
  const current = draft
  const { revision: expected, ...position } = current
  const values = Object.fromEntries(new FormData(form))
  pendingAction = true
  $('publish').disabled = true
  try {
    const result = await api(endpoint, 'POST', {...position, ...values}, expected)
    if (current !== draft) return
    $('editor').close()
    form.reset()
    await Promise.all([identity(), load(position.sheet)])
    const placed = data.notes.find(n => n.id === result.id)
    if (placed) $('notes').children[placed.seat].scrollIntoView({block:'nearest', behavior:reduce.matches?'instant':'smooth'})
    toast('새해 인사를 붙였어요.')
  } catch (error) {
    if (current !== draft) return
    if (error.message === '409' && await load(current.sheet) && draft === current) {
      const next = turns.findIndex((_,i) => !data.notes.some(n => n.seat === i))
      draft.seat = next >= 0 ? next : 0
      draft.sheet = next >= 0 ? data.sheet : data.sheet + 1
    }
    problem($('editor'), error)
  } finally {
    pendingAction = false
    $('publish').disabled = false
  }
}

$('act').onclick = async () => {
  if (!revision) return $('access').showModal()
  if (pendingAction || !opened) return
  const current = opened
  const remove = owned(current.note)
  if (!confirm(remove ? '이 쪽지를 삭제할까요?' : '이 쪽지를 신고할까요?')) return
  pendingAction = true
  $('act').disabled = true
  try {
    await api(endpoint + '/' + current.note.id + (remove ? '' : '/report'), remove ? 'DELETE' : 'POST', null, current.revision)
    if (current !== opened) return
    $('reader').close()
    await Promise.all([identity(), load()])
    toast(remove ? '쪽지를 삭제했어요.' : '신고를 접수했어요.')
  } catch (error) {
    if (current === opened) problem($('reader'), error)
  } finally {
    pendingAction = false
    $('act').disabled = false
  }
}

for (const [color, label] of Object.entries(colors)) {
  const item = document.createElement('input')
  item.type = 'radio'
  item.name = 'color'
  item.value = item.dataset.color = color
  item.defaultChecked = color === 'lemon'
  item.setAttribute('aria-label', label)
  item.onchange = () => { $('preview').dataset.color = color }
  $('colors').append(item)
}
form.elements.text.oninput = () => { $('count').textContent = form.elements.text.value.length + ' / 160' }
for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => button.closest('dialog').close()
$('write').onclick = () => write()
$('previous').onclick = () => load(page - 1, true)
$('next').onclick = () => load(page + 1, true)

function zoom(value) {
  const prev = $('sheet').getBoundingClientRect()
  const center = [(desk.scrollLeft + desk.clientWidth / 2) / prev.width, (desk.scrollTop + desk.clientHeight / 2) / prev.height]
  level = Math.min(2, Math.max(.75, value))
  $('sheet').style.setProperty('--zoom', level)
  $('smaller').disabled = level === .75
  $('larger').disabled = level === 2
  $('scale').textContent = Math.round(level * 100) + '%'
  desk.classList.toggle('zoomed', level > 1)
  const next = $('sheet').getBoundingClientRect()
  desk.scrollTo(center[0] * next.width - desk.clientWidth / 2, center[1] * next.height - desk.clientHeight / 2)
}
$('smaller').onclick = () => zoom(level - .25)
$('larger').onclick = () => zoom(level + .25)
$('scale').onclick = () => zoom(1)
desk.onpointerdown = event => {
  if (event.pointerType !== 'mouse' || event.button || level <= 1) return
  drag = { x:event.clientX, y:event.clientY, left:desk.scrollLeft, top:desk.scrollTop }
}
desk.onpointermove = event => {
  if (!drag || !event.buttons) return
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y
  if (!desk.hasPointerCapture(event.pointerId)) {
    if (Math.hypot(dx, dy) < 5) return
    desk.setPointerCapture(event.pointerId)
    desk.classList.add('panning')
  }
  desk.scrollTo(drag.left - dx, drag.top - dy)
}
desk.onpointerup = desk.onpointercancel = desk.onlostpointercapture = () => {
  drag = null
  desk.classList.remove('panning')
}

// Keep only the visible sheet current. Fall back to polling if a network blocks sockets.
let socket, retry, refresh, delay = 1500
function schedule() {
  if (!refresh) refresh = setTimeout(() => { refresh = null; load() }, 300 + Math.random() * 400)
}
function live() {
  if (document.hidden || socket) return
  const url = new URL(endpoint + '/live', location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const stream = socket = new WebSocket(url)
  stream.onopen = () => {
    if (stream !== socket) return
    state.dataset.live = 'true'
    delay = 1500
    schedule()
  }
  stream.onmessage = event => { if (event.data === 'refresh') schedule() }
  stream.onclose = () => {
    if (stream !== socket) return
    socket = null
    state.dataset.live = 'false'
    retry = setTimeout(live, delay + Math.random() * 400)
    delay = Math.min(delay * 2, 30000)
  }
}
function stop() {
  clearTimeout(retry)
  clearTimeout(refresh)
  refresh = null
  const old = socket
  socket = null
  old?.close()
  state.dataset.live = 'false'
}
function resume() { identity(); load(); live() }
document.onvisibilitychange = () => document.hidden ? stop() : resume()
window.addEventListener('pagehide', stop)
window.addEventListener('pageshow', e => { if (e.persisted) resume() })
setInterval(() => {
  if (!document.hidden && (socket?.readyState !== WebSocket.OPEN || !data || state.textContent.includes('다시'))) load()
}, 15000)
resume()
