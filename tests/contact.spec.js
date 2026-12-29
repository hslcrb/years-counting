import { expect, test } from '@playwright/test'

test.use({ reducedMotion: 'reduce', serviceWorkers: 'block' })

const gif = 'R0lGODlhAQABAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAAAAAACwAAAAAAQABAAACAkQBACH5BAAAAAAALAAAAAABAAEAgAAA/wAAAAICRAEAOw=='
const file = { name: 'party.gif', mimeType: 'image/gif', buffer: Buffer.from(gif, 'base64') }
const announcement = '오늘의 공지 <b>서울 자정</b>'
const earlier = { kind: 'answer', question: '이전 질문 <i>곧 새해인가요?</i>', body: '네, <strong>곧</strong> 만나요.' }
const make = () => crypto.randomUUID()
const self = { id: make(), name: '은하2000' }
const author = { id: make(), name: '달빛0001' }
const message = (text, at) => ({ id: make(), text, at, author, image: false })

// No API call or chat frame in these tests can reach a real customer or operator.
async function visit(page, baseURL, { hash = '', retry = false } = {}) {
  const origin = new URL(baseURL).origin
  const log = { identify: [], chat: [], history: [], board: [], developer: [], human: [], reads: [], unexpected: [] }
  let receipt
  await page.route(/^https?:/, route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin) return route.abort()
    const path = url.pathname
    const method = req.method()
    const send = (json, status = 200) => route.fulfill({ status, json })
    if (method === 'GET' && path === '/api/asked/board') {
      log.board.push(url.search)
      const old = url.searchParams.get('before') === '21'
      const data = old ? earlier : { kind: 'notice', question: '', body: announcement }
      const item = { id: make(), created: Date.now() - (old ? 60000 : 0), ...data }
      return send({ items: [item], next: old ? null : '21' })
    }
    if (method === 'POST' && path === '/api/asked/questions') {
      const data = req.postDataJSON()
      log.developer.push(data)
      if (retry && log.developer.length === 1) return send({ message: '잠시 후 다시 시도하세요.' }, 503)
      return send({ id: data.id, ok: true }, 201)
    }
    if (method === 'POST' && path === '/api/human/questions') {
      receipt = req.postDataJSON()
      log.human.push({ fields: Object.keys(receipt).sort(), question: receipt.question,
        unique: !!receipt.key && !!receipt.id && receipt.id !== receipt.key })
      return send({ id: receipt.id, created: Date.now() }, 201)
    }
    if (method === 'GET' && receipt && path === '/api/human/questions/' + receipt.id) {
      log.reads.push(req.headers().authorization === 'Bearer ' + receipt.key && !url.search)
      return send({ id: receipt.id, question: receipt.question, answer: '새해 복 많이 받으세요!', answered: Date.now() })
    }
    if (method === 'GET' && path.startsWith('/api/rooms/public/media/')) {
      return route.fulfill({ body: file.buffer, contentType: file.mimeType })
    }
    if (method === 'GET' && !path.startsWith('/api/')) return route.continue()
    log.unexpected.push([method, path])
    return route.abort()
  })
  await page.routeWebSocket('**/api/**', socket => {
    if (new URL(socket.url()).pathname !== '/api/rooms/public/socket') {
      log.unexpected.push('unexpected socket')
      return socket.close()
    }
    const send = value => socket.send(JSON.stringify(value))
    socket.onMessage(raw => {
      const frame = JSON.parse(raw)
      if (frame.type === 'identify') {
        log.identify.push(frame.archive === true && !!frame.key && Object.keys(frame).length === 3)
        send({ type: 'identity', self })
      } else if (frame.type === 'history') {
        log.history.push(frame.before)
        send({ type: 'history', before: '99', messages: [message('다른 페이지', 1)], next: null })
        send({ type: 'history', before: frame.before, messages: [message('어제의 대화', 2)], next: null })
      } else if (frame.type === 'chat') {
        log.chat.push(frame)
        send({ type: 'chat', message: { ...message(frame.text, Date.now()), author: self, image: !!frame.image } })
      } else if (frame.type === 'ping') send({ type: 'pong' })
      else log.unexpected.push(frame.type)
    })
    send({ type: 'hello', count: 2, messages: [message('오늘의 대화', Date.now())], next: '2' })
  })
  await page.goto('/' + hash)
  await expect(page.locator('#name')).toHaveText('은하2000 · 공개 채팅')
  expect(log.identify).toEqual([true])
  return log
}

test('recipient drafts and a public GIF stay isolated across retry, delivery and switching back', async ({ page, baseURL }) => {
  const log = await visit(page, baseURL, { retry: true })
  const input = page.locator('#message')
  const dev = page.locator('[data-to="dev"]')
  const ai = page.locator('[data-to="ai"]')
  const attachment = page.locator('#attach')
  const draft = page.locator('#draft')
  const note = page.locator('#chat-error')
  await input.fill('공개 채팅 초안')
  await page.locator('#file').setInputFiles(file)
  await expect(draft).toBeVisible()
  await dev.click()
  await expect(dev).toHaveAttribute('aria-pressed', 'true')
  await expect(input).toHaveAttribute('placeholder', '개발자에게 질문을 입력해보세요...')
  await expect(input).toHaveValue('')
  await expect(page.locator('#mail-guide')).toContainText('질문과 답이 함께 공개')
  await expect(attachment).toBeHidden()
  await expect(attachment).toBeDisabled()
  await expect(draft).toBeHidden()
  await page.locator('#file').setInputFiles(file)
  await expect(note).toContainText('질문에는 사진을 첨부할 수 없어요.')
  await input.fill('개발자에게 보내는 글')
  await ai.click()
  await expect(input).toHaveValue('')
  await expect(input).toHaveAttribute('placeholder', '한 사람에게 물어보세요...')
  await expect(page.locator('#mail-guide')).toContainText('익명의 사람이 읽고 한 명만 답해요')
  await expect(attachment).toBeHidden()
  await input.fill('사람에게 보내는 글')
  await dev.click()
  await expect(input).toHaveValue('개발자에게 보내는 글')
  await input.press('Enter')
  await expect(note).toContainText('다시 시도')
  await expect(input).toHaveValue('개발자에게 보내는 글')
  await page.locator('#send').click()
  await expect(note).toContainText('개발자에게 보냈어요.')
  await expect(input).toHaveValue('')
  expect(log.developer).toHaveLength(2)
  expect(log.developer[0]).toEqual({ id: expect.any(String), question: '개발자에게 보내는 글' })
  expect(log.developer[1]).toEqual(log.developer[0])
  await ai.click()
  await expect(input).toHaveValue('사람에게 보내는 글')
  await input.press('Enter')
  await expect(page.locator('#my-inbox')).toHaveText('답 대기 중 ↗')
  await expect(page.locator('#my-inbox')).toHaveAttribute('href', '/ai/#inbox')
  await expect(page.getByRole('link', { name: '답해 주기' })).toHaveAttribute('href', '/ai/#answer')
  expect(log.human).toEqual([{ fields: ['id', 'key', 'question'], question: '사람에게 보내는 글', unique: true }])
  expect(log.chat).toEqual([])
  await input.press('Backspace')
  await expect(input).toHaveAttribute('placeholder', '메시지 보내기')
  await expect(input).toHaveValue('공개 채팅 초안')
  await expect(attachment).toBeVisible()
  await expect(draft).toBeVisible()
  await input.press('Enter')
  await expect(page.locator('#messages .mine .content')).toHaveText('공개 채팅 초안')
  await expect(page.locator('#messages .mine .thumbnail img')).toHaveJSProperty('naturalWidth', 1)
  expect(log.chat).toEqual([{ type: 'chat', text: '공개 채팅 초안', image: 'data:image/gif;base64,' + gif }])
  expect(log.unexpected).toEqual([])
})

test('typed tags, mobile deep link and private answer status use the matching mailbox', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.install()
  const log = await visit(page, baseURL, { hash: '#ask-dev' })
  const input = page.locator('#message')
  await expect(page.locator('#chat')).toBeVisible()
  await expect(page.locator('#recipient')).toHaveText('@개발자 ×')
  await page.locator('#recipient').click()
  await input.fill('@개발자 이 문장만 보내요')
  await expect(input).toHaveValue('이 문장만 보내요')
  await input.press('Enter')
  await expect(input).toHaveValue('')
  await page.locator('#recipient').click()
  await input.fill('@AI 새해 첫 소원은?')
  await expect(input).toHaveValue('새해 첫 소원은?')
  await input.press('Enter')
  await expect(page.locator('#my-inbox')).toContainText('답 대기 중')
  await page.clock.fastForward(31000)
  await expect(page.locator('#my-inbox')).toContainText('답 도착')
  expect(log.reads).toEqual([true])
  expect(log.developer.map(item => item.question)).toEqual(['이 문장만 보내요'])
  expect(log.human.map(item => item.question)).toEqual(['새해 첫 소원은?'])
  expect(log.chat).toEqual([])
  expect(log.unexpected).toEqual([])
})

test('safe bulletin pagination and earlier chat use separate cursors, GitHub links directly to source', async ({ page, baseURL }) => {
  const log = await visit(page, baseURL)
  const source = page.getByRole('link', { name: 'GitHub 저장소' })
  await expect(source).toHaveAttribute('href', 'https://github.com/hslcrb/years-counting')
  await expect(source).toHaveAttribute('rel', /noopener/)
  await expect(source.locator('svg')).toBeVisible()
  await expect(page.locator('#board-preview')).toHaveText(announcement)
  await page.locator('#chat-guide').click()
  const drawer = page.locator('#bulletins')
  const more = drawer.locator('#board-more')
  await expect(drawer).toBeVisible()
  await expect(drawer.locator('article p')).toHaveText(announcement)
  await more.click()
  await expect(drawer.locator('article p')).toHaveText([announcement, earlier.question, earlier.body])
  await expect(drawer.locator('article b')).toHaveText(['공지', '개발자 답변'])
  await expect(page.locator('#board-list article p *, #board-preview *')).toHaveCount(0)
  await expect(more).toBeHidden()
  expect(log.board.at(-1)).toBe('?before=21')
  expect(log.history).toEqual([])
  await drawer.getByRole('button', { name: '공지 닫기' }).click()
  const previous = page.getByRole('button', { name: '이전 대화 보기 ↑' })
  await previous.click()
  await expect(page.locator('#messages .content')).toHaveText(['어제의 대화', '오늘의 대화'])
  await expect(previous).toBeHidden()
  expect(log.history).toEqual(['2'])
  expect(log.unexpected).toEqual([])
})
