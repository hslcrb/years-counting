import './mail.css'

const find = selector => document.querySelector(selector)
const posted = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' })
const boardPath = '/api/asked/board'
const modulePath = new URL('/human-inbox.js', location.origin).href
const exchange = () => import(/* @vite-ignore */ modulePath)
const tags = { dev: '@개발자', ai: '@ai' }

function entry(item) {
  const article = document.createElement('article')
  const header = document.createElement('div')
  const stamp = document.createElement('time')
  stamp.textContent = posted.format(item.created)
  const label = document.createElement('b')
  label.textContent = item.kind === 'notice' ? '공지' : '개발자 답변'
  header.append(label, stamp)
  article.append(header)
  for (const line of [item.question, item.body]) {
    if (!line) continue
    const text = document.createElement('p')
    text.textContent = line
    article.append(text)
  }
  return article
}

function board() {
  const pin = find('#chat-guide')
  const drawer = find('#bulletins')
  const more = find('#board-more')
  const list = find('#board-list')
  const state = find('#board-state')
  const preview = find('#board-preview')
  const fallback = preview.textContent
  let next, active
  async function update(before) {
    active?.abort()
    const controller = active = new AbortController()
    more.disabled = true
    state.textContent = drawer.open ? '글을 불러오는 중…' : ''
    try {
      const url = boardPath + (before ? '?before=' + encodeURIComponent(before) : '')
      const response = await fetch(url, { cache: 'no-store', redirect: 'error',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(9000)]) })
      if (!response.ok) throw new Error()
      const data = await response.json()
      if (controller.signal.aborted) return
      const rows = data.items.map(entry)
      if (!before) {
        list.replaceChildren()
        const item = data.items[0]
        find('#board-kind').textContent = item?.kind === 'answer' ? '개발자 답변' : '공지'
        preview.textContent = item?.body || fallback
      }
      list.append(...rows)
      state.textContent = list.childElementCount ? '' : '아직 올라온 글이 없어요.'
      next = data.next
      more.textContent = '이전 글 보기'
      more.hidden = !next
    } catch {
      if (controller.signal.aborted) return
      state.textContent = '공지와 답변을 불러오지 못했어요.'
      next = before
      more.textContent = '다시 시도'
      more.hidden = false
    } finally {
      if (!controller.signal.aborted) more.disabled = false
    }
  }
  more.onclick = () => update(next)
  pin.onclick = () => {
    drawer.showModal()
    drawer.scrollTop = 0
    update()
  }
  const poll = () => {
    if (!drawer.open && !document.hidden && !pin.hidden) update()
  }
  setInterval(poll, 30000)
  document.addEventListener('visibilitychange', poll)
  return poll
}

export function mailComposer({ input, warn, refresh, blocked }) {
  const poll = board()
  const chips = [...document.querySelectorAll('[data-to]')]
  const tag = find('#recipient')
  const hint = find('#mail-guide')
  const link = find('#my-inbox')
  const sheet = find('#compose')
  const drafts = { chat: '', dev: '', ai: '' }
  let target = 'chat', busy = false, retry, generation = 0, watching

  function render() {
    const selected = target !== 'chat'
    for (const chip of chips) {
      chip.setAttribute('aria-pressed', String(chip.dataset.to === target))
      chip.disabled = busy
    }
    tag.hidden = hint.hidden = !selected
    tag.disabled = busy
    tag.textContent = selected ? tags[target] + ' ×' : ''
    find('#attach').hidden = selected
    sheet.classList.toggle('mailing', selected)
    input.placeholder = target === 'dev' ? '개발자에게 질문을 입력해보세요...' :
      target === 'ai' ? '한 사람에게 물어보세요...' : '메시지 보내기'
    input.setAttribute('aria-label', selected ? tags[target] + ' 질문' : '채팅 메시지')
    input.setAttribute('aria-describedby', selected ? 'mail-guide' : 'name')
    hint.textContent = target === 'dev'
      ? '개발자만 받아요. 답변하면 질문과 답이 함께 공개돼요. 개인정보는 빼 주세요.'
      : 'AI 대신 익명의 사람이 읽고 한 명만 답해요. 답은 내 질문함에 도착해요. 개인정보는 빼 주세요.'
    if (target === 'ai') {
      const page = document.createElement('a')
      page.href = '/ai/'
      page.target = '_blank'
      page.rel = 'noopener'
      page.textContent = ' 질문 전용 화면 ↗'
      hint.append(page)
    }
    find('#send').setAttribute('aria-label', selected ? tags[target] + '에게 보내기' : '보내기')
    input.value = drafts[target]
    refresh()
  }

  function choose(to, pasted) {
    if (busy || blocked()) return
    drafts[target] = pasted === undefined ? input.value : ''
    target = target === to ? 'chat' : to
    if (pasted !== undefined && pasted) drafts[target] = pasted
    warn('', true)
    render()
    input.focus({ preventScroll: true })
  }
  for (const chip of chips) chip.onclick = () => choose(chip.dataset.to)
  tag.onclick = () => choose('chat')
  input.addEventListener('keydown', event => {
    if (target !== 'chat' && !input.value && event.key === 'Backspace' && !event.isComposing) {
      event.preventDefault()
      choose('chat')
    }
  })

  function parse() {
    if (target !== 'chat' || busy || blocked()) return false
    const match = input.value.match(/^\s*@(개발자|ai)(?:\s+|$)/i)
    if (!match) return false
    choose(match[1] === '개발자' ? 'dev' : 'ai', input.value.slice(match[0].length))
    return true
  }

  async function send(question) {
    if (busy || !question) return
    const previous = generation
    const to = target
    busy = true
    drafts[to] = question
    render()
    try {
      if (to === 'ai') {
        const box = await exchange()
        watching = await box.ask(question)
        link.textContent = '답 대기 중 ↗'
      } else {
        if (retry?.question !== question) retry = { id: crypto.randomUUID(), question }
        const response = await fetch('/api/asked/questions', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(retry),
          redirect: 'error', signal: AbortSignal.timeout(12000),
        })
        const data = await response.json()
        if (!response.ok || !data.ok || data.id !== retry.id) {
          if (previous === generation) warn(data.message || '질문을 보내지 못했어요.')
          return
        }
        retry = null
      }
      if (previous !== generation) return
      drafts[to] = ''
      warn(to === 'dev' ? '개발자에게 보냈어요. 답변은 채팅 상단에 올라와요.' : '질문을 보냈어요. 질문함에서 답을 확인하세요.')
    } catch (error) {
      if (previous === generation) warn(to === 'ai' && error.name === 'Error' ? error.message : '전송을 확인하지 못했어요. 같은 질문으로 다시 시도해 주세요.')
    } finally {
      if (previous === generation) {
        busy = false
        render()
      }
    }
  }

  setInterval(async () => {
    if (!watching || document.hidden) return
    const item = watching
    try {
      const status = await (await exchange()).readItem(item)
      if (item !== watching || !(status.answer || status.reported || status.blocked)) return
      link.textContent = status.reported || status.blocked ? '질문함 ↗' : '답 도착 ↗'
      watching = null
    } catch (error) {
      if (item === watching && error.status === 404) {
        watching = null
        link.textContent = '질문함 ↗'
      }
    }
  }, 30000)
  return {
    get active() { return target !== 'chat' },
    get busy() { return busy },
    send, parse, poll, choose,
    reset() {
      generation++
      target = 'chat'
      busy = false
      retry = null
      drafts.chat = drafts.ai = drafts.dev = ''
      render()
    },
  }
}
