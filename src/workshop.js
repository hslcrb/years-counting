import gsap from 'gsap'
import markup from './workshop.html?raw'
import { paintStickerText } from './sticker-text.js'
import { applyTuning } from './look-tuning.js'
import { validateLook } from './look-format.js'
import { decodeLook } from './look-store.js'
import { editions, publicLook } from './editions.js'
import './workshop.css'

const find = selector => document.querySelector(selector)
const valid = id => /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)
const link = id => location.origin + '/?preset=' + encodeURIComponent(id)
const date = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', timeZone: 'Asia/Seoul' })
const prefix = 'ny-published:'
const maxBytes = 1536 * 1024
const limitText = '공개 용량은 1.5MiB까지예요. 사진을 줄이거나 파일 탭에서 백업해 주세요.'

function element(tag, text = '') {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}

function illustration(parent, src) {
  const img = new Image()
  img.src = src.startsWith('data:') ? src : '/stickers/' + src + '.svg'
  img.alt = ''
  img.draggable = false
  parent.append(img)
  return img
}

// The feed draws palettes and text only. User attachments load on a deliberate detail visit.
function postcard(look) {
  const card = element('span')
  card.className = 'postcard'
  card.ariaHidden = 'true'
  card.dataset.font = look.font || 'default'
  for (const key of ['sky', 'card', 'accent', 'text']) {
    card.style.setProperty('--p-' + key, look.colors[key])
  }
  if (look.tuning) applyTuning(card, look.tuning)
  if (look.background) illustration(card, look.background).className = 'post-bg'
  const title = element('b')
  if (look.logo) illustration(title, look.logo)
  else if (look.title || (look.font && look.font !== 'default')) {
    title.textContent = look.title || document.body.dataset.year
    if (title.textContent.length > 7) title.classList.add('long')
  } else {
    for (const digit of document.body.dataset.year) {
      const image = new Image()
      image.alt = ''
      image.src = '/year/' + digit + '.webp'
      title.append(image)
    }
  }
  const row = element('span')
  row.className = 'post-row'
  for (const n of ['00', '00', '00', '07', '527']) row.append(element('i', n))
  card.append(title, row)
  for (const item of look.stickers ?? []) {
    const img = item.src === 'text' ? element('span') : illustration(card, item.src)
    if (item.src === 'text') {
      paintStickerText(img, item)
      card.append(img)
    }
    img.style.opacity = (item.opacity ?? 100) / 100
    img.style.left = item.x + '%'
    img.style.top = item.y + '%'
    img.style.width = item.size * .60 + '%'
    img.style.transform = 'translate(-50%,-50%) rotate(' + item.angle + 'deg) scaleX(' + (item.flip ? -1 : 1) + ')'
  }
  return card
}

async function api(path, options = {}) {
  const response = await fetch('/api/presets' + path, {
    ...options, signal: AbortSignal.timeout(18000), redirect: 'error', referrerPolicy: 'strict-origin',
  })
  const result = await response.json()
  if (!response.ok) throw Object.assign(new Error(result.message || '요청을 처리할 수 없어요.'), { status: response.status })
  return result
}

export function setupWorkshop({ read, apply, ready }) {
  document.body.insertAdjacentHTML('beforeend', markup)
  const dialog = find('#workshop')
  const submit = find('#submit-preset')
  const status = find('#work-status')
  const name = find('#preset-name')
  const grid = find('#work-grid')
  const field = find('#work-share input')
  const remove = find('#remove-preset')
  const report = find('#report-preset')
  const use = find('#apply-preset')
  const mine = new Map()
  const launch = find('#open-workshop')
  const inside = find('#studio-workshop')
  let active = 'featured', generation = 0, current, busy = false
  let storage = true
  try {
    for (const key of Object.keys(localStorage).filter(key => key.startsWith(prefix))) {
      try {
        const item = JSON.parse(localStorage.getItem(key))
        if (valid(item.id) && valid(item.key) && key === prefix + item.id) mine.set(item.id, item)
      } catch { /* Ignore a damaged record without losing other owner keys. */ }
    }
  } catch { storage = false }

  function message(text = '', warning = false) {
    status.textContent = text
    status.classList.toggle('warning', warning)
  }
  function warn(error) {
    message(error instanceof TypeError || error.name === 'TimeoutError' ?
      '연결이 불안정해요. 잠시 후 다시 시도해 주세요.' : error.message, true)
  }
  async function action(work) {
    if (busy) return
    busy = true
    dialog.setAttribute('aria-busy', 'true')
    find('#work-body').inert = true
    try { await work() }
    catch (error) { warn(error) }
    finally {
      busy = false
      dialog.setAttribute('aria-busy', 'false')
      find('#work-body').inert = false
    }
  }
  function view(detail) {
    generation++
    find('#work-list').hidden = detail
    find('#work-detail').hidden = !detail
    find('#publish-current').hidden = detail
    find('#work-publish').hidden = true
    find('#work-info').hidden = true
    find('#work-art').replaceChildren()
    find('#preset-copy').replaceChildren()
    find('#work-body').scrollTop = 0
    current = null
    message()
    if (!dialog.open) dialog.showModal()
    return generation
  }

  async function shelf(tab) {
    if (busy) return
    active = tab
    const ticket = view(false)
    grid.replaceChildren()
    for (const btn of dialog.querySelectorAll('[data-shelf]')) {
      btn.setAttribute('aria-pressed', btn.dataset.shelf === tab)
    }
    const empty = find('#work-empty')
    empty.textContent = ''
    let items
    if (tab === 'featured') items = editions
    if (tab === 'mine') items = [...mine.values()].sort((a,b) => b.created - a.created)
    if (tab === 'public') {
      message('새 작품을 불러오는 중…')
      try { items = (await api('')).items }
      catch (error) { if (ticket === generation) warn(error); return }
    }
    if (ticket !== generation) return
    message()
    if (!items.length) empty.textContent = tab === 'mine' ?
      '이 브라우저에서 공개한 작품이 여기에 모여요.' : '아직 공개된 작품이 없어요. 첫 번째 시계를 올려 보세요.'
    for (const item of items) {
      const button = element('button')
      button.dataset.edition = item.id
      button.append(postcard(item.look ?? item), element('strong', item.name))
      if (item.created) button.append(element('small', date.format(item.created)))
      button.onclick = () => detail(item.id)
      grid.append(button)
    }
    if (items.length && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      gsap.from([...grid.children], { y: 10, opacity: 0, duration: .22, stagger: .025, clearProps: 'opacity,transform' })
    }
  }

  function sample(item) {
    find('#work-art').replaceChildren(postcard(item.look ?? item))
    const list = find('#preset-copy')
    list.replaceChildren()
    if (!item.look) return
    const { title, logo, brand, greeting } = item.look
    const rows = [['상단 이름', brand], ['중앙', logo ? '이미지 로고' : title || document.body.dataset.year], ['자정 인사', greeting]]
    for (const [key, value] of rows) list.append(element('dt', key), element('dd', value || '없음'))
  }

  function showItem(item, posted) {
    current = item
    sample(item)
    find('#work-info').hidden = false
    const owner = mine.has(item.id)
    find('#work-info h3').textContent = item.name
    find('#work-info .work-tag').textContent = posted ? '공개 완료' :
      owner ? '내 작품' : item.created ? date.format(item.created) + ' 공개' : '추천 프리셋'
    find('#work-description').textContent = posted ? '아래 주소를 복사해 친구에게 보내세요.' :
      '적용하면 이 기기의 문구와 장식이 바뀌어요. 꾸미기에서 실행 취소할 수 있어요.'
    if (!item.look) find('#work-description').textContent = '내 기기에 남아 있는 작품 정보예요.'
    find('#work-share').hidden = !item.look
    use.hidden = posted || !item.look
    remove.hidden = !owner
    report.hidden = owner || !item.created
    report.disabled = false
    remove.textContent = '공개한 작품 삭제'
    field.value = link(item.id)
    message()
  }
  async function detail(id) {
    const ticket = view(true)
    message('프리셋을 불러오는 중…')
    try {
      const edition = editions.find(item => item.id === id)
      if (!edition && !valid(id)) throw new Error('주소가 올바르지 않아요.')
      const result = edition || await api('/' + id)
      if (generation !== ticket) return
      showItem({ ...result, look: validateLook(result.look) })
    } catch (error) {
      if (ticket !== generation) return
      if (mine.has(id)) showItem(mine.get(id))
      warn(error)
    }
  }

  function publish() {
    if (busy) return
    view(true)
    const look = publicLook(read())
    const suggested = look.title || look.brand || '나의 새해 시계'
    name.value = [...suggested].slice(0, 40).join('')
    current = { look }
    sample(current)
    find('#work-publish').hidden = false
    const images = [look.background, look.logo, ...look.stickers.map(s => s.src)].filter(src => src?.startsWith('data:')).length
    const include = ['문구·상단 이름·자정 인사', '색과 스티커']
    if (images) include.push('직접 추가한 이미지 ' + images + '개')
    if (look.customFont) include.push('내 글꼴 원본')
    const bytes = new Blob([JSON.stringify({ look, name: name.value })]).size
    find('#work-includes').textContent = include.join(', ') + ' · ' + Math.ceil(bytes / 1024).toLocaleString('ko-KR') + ' KiB'
    submit.disabled = !storage
    if (bytes > maxBytes) message(limitText, true)
    if (!storage) message('삭제 키를 보관하려면 이 사이트의 브라우저 저장소를 허용해 주세요.', true)
    name.focus({ preventScroll: true })
  }

  find('#work-publish').onsubmit = event => {
    event.preventDefault()
    action(async () => {
      const title = name.value.trim()
      if (!title || [...title].length > 40) throw new Error('작품 이름은 1~40자로 입력해 주세요.')
      const look = validateLook(current.look)
      const body = JSON.stringify({ name: title, look })
      if (new Blob([body]).size > maxBytes) throw new Error(limitText)
      // Persist the owner key *before* the request. A lost response must not
      // orphan the work. Retrying the same snapshot reuses its reserved ID.
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))
      const pending = btoa(String.fromCharCode(...new Uint8Array(hash)))
      const prior = [...mine.values()].find(record => record.pending === pending)
      const id = prior?.id ?? crypto.randomUUID()
      const key = prior?.key ?? crypto.randomUUID()
      const record = { id, key, pending, created: Date.now(), name: title, title: look.title, colors: look.colors }
      try { localStorage.setItem(prefix + id, JSON.stringify(record)) }
      catch { throw new Error('삭제 키를 저장할 공간이 필요해요. 브라우저 저장 공간을 확인해 주세요.') }
      mine.set(id, record)
      message('창작마당에 공개하는 중…')
      try {
        const result = await api('', { method: 'POST', body, headers: {
          'Content-Type': 'application/json', 'X-Preset-Id': id, 'X-Preset-Key': key,
        } })
        if (result.id !== id || result.key !== key) throw new Error()
      } catch (error) {
        if (error.status >= 400 && error.status < 500 && !prior) {
          mine.delete(id)
          localStorage.removeItem(prefix + id)
          throw error
        }
        throw new Error('공개 여부를 확인하지 못했어요. 내 작품에서 확인하거나 같은 내용으로 다시 시도해 주세요.')
      }
      delete record.pending
      find('#work-publish').hidden = true
      showItem({ ...record, look }, true)
      try { localStorage.setItem(prefix + id, JSON.stringify(record)) }
      catch { message('삭제 키를 보관하지 못했어요. 이 탭을 닫기 전에 작품을 삭제할 수 있어요.', true) }
    })
  }
  use.onclick = () => action(async () => {
    message('이미지와 글꼴을 확인하는 중…')
    const look = validateLook(current.look)
    const face = await decodeLook(look)
    apply(look, face)
    dialog.close()
  })
  field.onclick = () => field.select()
  find('#copy-preset').onclick = async () => {
    const ticket = generation
    try {
      await navigator.clipboard.writeText(field.value)
      if (ticket === generation) message('작품 주소를 복사했어요.')
    } catch {
      if (ticket !== generation) return
      field.select()
      message('선택된 주소를 복사해 주세요.')
    }
  }
  report.onclick = () => action(async () => {
    await api('/' + current.id + '/report', { method: 'POST' })
    report.disabled = true
    message('신고를 접수했어요.')
  })
  remove.onclick = () => {
    if (remove.textContent !== '삭제 확인') {
      remove.textContent = '삭제 확인'
      return message('공개 목록에서 사라지고 작품 주소도 닫혀요. 삭제하려면 한 번 더 눌러 주세요.')
    }
    action(async () => {
      const { id } = current
      try {
        await api('/' + id, { method: 'DELETE', headers: { Authorization: 'Bearer ' + mine.get(id).key } })
      } catch (error) {
        if (error.status !== 404) throw error
      }
      mine.delete(id)
      localStorage.removeItem(prefix + id)
      dialog.close()
    })
  }
  find('#work-back').onclick = () => shelf(active)
  find('#publish-current').onclick = publish
  for (const btn of dialog.querySelectorAll('[data-shelf]')) btn.onclick = () => shelf(btn.dataset.shelf)
  dialog.oncancel = event => { if (busy) event.preventDefault() }
  find('#work-close').onclick = () => { if (!busy) dialog.close() }
  dialog.onclick = event => { if (!busy && event.target === dialog) dialog.close() }
  dialog.onclose = () => {
    generation++
    find('#work-art').replaceChildren()
    find('#preset-copy').replaceChildren()
    current = null
    const url = new URL(location.href)
    if (url.searchParams.has('preset')) {
      url.searchParams.delete('preset')
      history.replaceState(null, '', url)
    }
  }
  launch.onclick = () => shelf('featured')
  inside.onclick = () => shelf('featured')
  find('#studio-publish').onclick = publish
  ready.then(() => {
    launch.disabled = false
    const params = new URLSearchParams(location.search)
    if (params.has('preset') && !params.has('room')) detail(params.get('preset'))
  })
}
