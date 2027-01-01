import { expect, test } from '@playwright/test'

test.use({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width: 1280, height: 900 } })

// Fictional entries only. Cue and duration belong to the silent test signal.
const duration = 32
const captions = [
  [0, '시작 표식'], [9.99, '앞쪽 경계'], [10, '첫 표식'], [13, ''],
  [15.25, '둘째 표식'], [19, ''], [21, '셋째 표식'], [27, '끝쪽 경계'],
]
const tracks = [
  { id: 1, title: '시험 신호 가', artist: '가상 연주자', aliases: ['Blue Lantern'], cue: 16 },
  { id: 2, title: '시험 신호 나', artist: '연습실 둘', aliases: ['Green Compass'], cue: 20 },
  { id: 3, title: '시험 신호 다', artist: '연습실 셋', aliases: ['Amber Marker'], cue: 24 },
].map(track => ({ ...track, duration, wave: Array(64).fill(0) }))

// Mono PCM with zero-valued samples. Let the browser handle play, pause,
// metadata and seeking so the test never has to fake playback state.
const rate = 8000
const silence = Buffer.alloc(44 + duration * rate * 2)
silence.write('RIFF', 0)
silence.writeUInt32LE(silence.length - 8, 4)
silence.write('WAVEfmt ', 8)
silence.writeUInt32LE(16, 16)
silence.writeUInt16LE(1, 20)
silence.writeUInt16LE(1, 22)
silence.writeUInt32LE(rate, 24)
silence.writeUInt32LE(rate * 2, 28)
silence.writeUInt16LE(2, 32)
silence.writeUInt16LE(16, 34)
silence.write('data', 36)
silence.writeUInt32LE(silence.length - 44, 40)

function serveSilence(route) {
  const range = route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)
  const start = range ? Number(range[1]) : 0
  const end = Math.min(Number(range?.[2] || silence.length - 1), silence.length - 1)
  const headers = { 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' }
  if (start > end) return route.fulfill({ status: 416, headers: { 'Content-Range': 'bytes */' + silence.length } })
  if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + silence.length
  return route.fulfill({ status: range ? 206 : 200, headers, contentType: 'audio/wav', body: silence.subarray(start, end + 1) })
}

test.beforeEach(async ({ page, baseURL }) => {
  const { origin, hostname } = new URL(baseURL)
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(hostname)
  await page.clock.install({ time: new Date('2026-12-31T14:30:00Z') })
  await page.routeWebSocket(/.*/, () => {}) // No chat, remote sockets or hot reload.
  await page.route(/^https?:/, async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin || request.method() !== 'GET') return route.abort()
    if (url.pathname === '/api/playlist') return route.fulfill({ json: { tracks } })
    if (url.pathname === '/api/playlist/time') {
      const nowMs = await page.evaluate(() => Date.now())
      return route.fulfill({ json: { nowMs } })
    }
    if (/^\/api\/playlist\/[123]$/.test(url.pathname)) return serveSilence(route)
    if (/^\/api\/playlist\/[123]\/captions$/.test(url.pathname)) return route.fulfill({json:captions})
    if (url.pathname.startsWith('/api/') || request.resourceType() === 'media') return route.abort()
    return route.continue() // Only the local test server supplies application assets.
  })
  await page.addInitScript(() => {
    window.playAttempts = []
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (...args) {
      if (this.id === 'playlist-audio') window.playAttempts.push(this.src)
      return play.apply(this, args)
    }
  })
  await page.goto('/')
  await expect(page.locator('#playlist-open')).toBeVisible()
})

const audio = page => page.locator('#playlist-audio')
const panel = page => page.locator('#playlist-panel')
const track = (page, id) => page.locator('#playlist-panel [data-track="' + id + '"]')
const attempts = page => page.evaluate(() => window.playAttempts.length)

async function open(page) {
  await page.locator('#playlist-open').click()
  await expect(panel(page)).toBeVisible()
  await expect(track(page, 1)).toBeVisible()
}

async function expectPlaying(page, id) {
  await expect(audio(page)).toHaveAttribute('src', new RegExp('/api/playlist/' + id + '$'))
  await expect(audio(page)).toHaveJSProperty('paused', false)
  await expect.poll(() => audio(page).evaluate(node => node.readyState)).toBeGreaterThanOrEqual(2)
}

test('the panel opens without autoplay, leaves the page interactive and closes by keyboard or button', async ({ page }) => {
  await expect(panel(page)).toBeHidden()
  await open(page)
  expect(await panel(page).evaluate(node => node.matches(':modal') || node.getAttribute('aria-modal') === 'true')).toBe(false)
  await expect(audio(page)).toHaveJSProperty('autoplay', false)
  await expect(audio(page)).toHaveJSProperty('paused', true)
  await page.locator('#playlist-query').focus()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await open(page)
  await page.locator('#playlist-close').click()
  await expect(panel(page)).toBeHidden()
  expect(await attempts(page)).toBe(0)
})

async function dragTo(page, x, y) {
  const handle = page.locator('#playlist-drag')
  const start = await handle.evaluate(node => {
    const rect = node.getBoundingClientRect()
    const y = rect.top + rect.height / 2
    for (const fraction of [.5, .25, .15, .75]) {
      const x = rect.left + rect.width * fraction
      const hit = document.elementFromPoint(x, y)
      if (node.contains(hit) && !hit.closest('button, input, a')) return { x, y }
    }
    throw new Error('No unobstructed point on the drag handle')
  })
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 8 })
  await page.mouse.up()
}

async function expectClamped(page) {
  await expect(panel(page)).toBeVisible()
  await expect.poll(() => panel(page).evaluate(node => {
    const box = node.getBoundingClientRect()
    return Math.min(box.left, box.top, innerWidth - box.right, innerHeight - box.bottom)
  })).toBeGreaterThanOrEqual(-1)
}

test('dragging to opposite corners and resizing to a phone keeps the full panel on screen', async ({ page }) => {
  await open(page)
  await dragTo(page, 1, 1)
  await expectClamped(page)
  const first = await panel(page).boundingBox()
  await dragTo(page, 1279, 899)
  await expectClamped(page)
  const last = await panel(page).boundingBox()
  expect(last.x - first.x).toBeGreaterThan(100)
  expect(last.y - first.y).toBeGreaterThan(50)
  await page.setViewportSize({ width: 360, height: 640 })
  await expectClamped(page)
  await expect(page.locator('#playlist-close')).toBeInViewport()
})

test('title, artist and alias filtering leads to a single-song view and back without losing playback', async ({ page }) => {
  await open(page)
  const search = page.locator('#playlist-query')
  await search.fill('신호 다')
  await expect(track(page, 3)).toBeVisible()
  await expect(track(page, 1)).toBeHidden()
  await search.fill('가상 연주자')
  await expect(track(page, 1)).toBeVisible()
  await expect(track(page, 3)).toBeHidden()
  await search.fill('compass')
  await expect(track(page, 2)).toBeVisible()
  await expect(track(page, 1)).toBeHidden()
  expect(await attempts(page)).toBe(0)
  await track(page, 2).click()
  await expectPlaying(page, 2)
  await expect(search).toBeHidden()
  await expect(page.locator('#playlist-title')).toHaveText(tracks[1].title)
  await expect(page.locator('#playlist-prev,#playlist-next')).toHaveCount(0)
  await page.locator('#playlist-play').click()
  await expect(audio(page)).toHaveJSProperty('paused', true)
  await page.locator('#playlist-play').click()
  await expectPlaying(page, 2)
  await page.locator('#ny-back').click()
  await expect(search).toHaveValue('compass')
  await expectPlaying(page, 2)
  await search.fill('1')
  await expect(track(page, 2)).toHaveCount(0)
  await page.locator('#ny-return').click()
  await expect(page.locator('#playlist-title')).toHaveText(tracks[1].title)
  await page.locator('#ny-back').click()
  await track(page, 1).click()
  await expectPlaying(page, 1)
})

test('automatic continuation selects a song of the same mood and remembers opt-out', async ({ page }) => {
  await open(page)
  await track(page, 2).click()
  await expectPlaying(page, 2)
  const auto = page.locator('#ny-auto')
  await expect(auto).toHaveAttribute('aria-pressed','true')
  const finish = () => audio(page).evaluate(node => { node.currentTime = node.duration - .08 })
  await finish()
  // This fixture's only other song of the same mood is ID 1, not ID 3.
  await expectPlaying(page, 1)
  await expect(page.locator('#playlist-title')).toHaveText(tracks[0].title)
  await auto.click()
  await expect(auto).toHaveAttribute('aria-pressed','false')
  const count = await attempts(page)
  await finish()
  await expect(audio(page)).toHaveJSProperty('ended', true)
  await expect(page.locator('#playlist-status')).toContainText('곡이 끝났어요')
  expect(await attempts(page)).toBe(count)
  await page.reload()
  await open(page)
  await track(page, 2).click()
  await expect(auto).toHaveAttribute('aria-pressed','false')
})

test('synthetic caption cues omit pauses and unsafe boundaries, preview a selected cue, and reset', async ({ page }) => {
  await open(page)
  await track(page, 1).click()
  await expectPlaying(page, 1)
  const markers = page.locator('#ny-verses [data-cue]')
  await expect(markers).toHaveCount(3)
  expect(await markers.evaluateAll(items => items.map(item => Number(item.dataset.cue)))).toEqual([10,15.25,21])
  const cue = page.locator('#playlist-cue')
  await markers.first().click()
  await expect(cue).toContainText('0:10.00')
  await expect(markers.first()).toHaveAttribute('aria-current','true')
  await expect.poll(()=>audio(page).evaluate(node=>node.currentTime)).toBeGreaterThanOrEqual(7.95)
  await cue.click()
  await expect(page.locator('.ny-singing')).toHaveText('첫 표식')
  await expect(page.locator('#ny-caption')).toHaveText('첫 표식')
  const captionsToggle = page.locator('#ny-subtitles')
  await captionsToggle.click()
  await expect(captionsToggle).toHaveAttribute('aria-pressed','false')
  await expect(page.locator('#ny-caption')).toBeHidden()
  await captionsToggle.click()
  await markers.nth(1).click()
  await expect(cue).toContainText('0:15.25')
  await expect(page.locator('#playlist-status')).toContainText('23:59:44.75')
  await page.getByRole('button', {name:'추천 구간으로'}).click()
  await expect(cue).toContainText('0:16.00')
  await markers.last().click()
  await page.locator('#playlist-rehearse').click()
  await expect(page.locator('#last')).toBeVisible()
  await expect.poll(() => audio(page).evaluate(node =>
    Math.abs(node.currentTime + Number(document.querySelector('#last').textContent) - 21)
  )).toBeLessThan(1.5)
  await page.keyboard.press('Escape')
  await page.locator('#playlist-open').click()
  await page.locator('#ny-back').click()
  await track(page, 2).click()
  await expect(cue).toContainText('0:20.00')
})

test('midnight sync is explicitly armed, checks the clock and can be disarmed', async ({ page }) => {
  await open(page)
  await track(page, 1).click()
  await expectPlaying(page, 1)
  await page.locator('#playlist-play').click()
  await expect(audio(page)).toHaveJSProperty('paused', true)
  const arm = page.locator('#playlist-arm')
  await expect(arm).toHaveAttribute('aria-pressed', 'false')
  const sync = page.waitForResponse(response => new URL(response.url()).pathname === '/api/playlist/time')
  await arm.click()
  expect((await sync).ok()).toBe(true)
  await expect(arm).toHaveAttribute('aria-pressed', 'true')
  await arm.click()
  await expect(arm).toHaveAttribute('aria-pressed', 'false')
  await expect(audio(page)).toHaveJSProperty('paused', true)
})

test('the ten-second rehearsal lines up the selected cue and cancellation stops it without changing the live target', async ({ page }) => {
  await open(page)
  const target = '2027-01-01T00:00:00+09:00'
  await expect(page.locator('time').first()).toHaveAttribute('datetime', target)
  await track(page, 2).click()
  await expectPlaying(page, 2)
  await page.locator('#playlist-rehearse').click()
  await expect(page.locator('#last')).toBeVisible()
  await expect(page.locator('#last')).toHaveText('10')
  await expectPlaying(page, 2)
  await expect.poll(() => audio(page).evaluate((node, cue) =>
    Math.abs(node.currentTime + Number(document.querySelector('#last').textContent) - cue), tracks[1].cue,
  )).toBeLessThan(1.5)
  await page.keyboard.press('Escape')
  await expect(page.locator('#board')).toBeVisible()
  await expect(page.locator('#last')).toBeHidden()
  await expect(audio(page)).toHaveJSProperty('paused', true)
  const stopped = await attempts(page)
  await page.clock.fastForward(12_000)
  await expect(page.locator('#board')).toBeVisible()
  await expect(page.locator('time').first()).toHaveAttribute('datetime', target)
  await expect(audio(page)).toHaveJSProperty('paused', true)
  expect(await attempts(page)).toBe(stopped)
})

async function reachHighlight(page) {
  await open(page)
  await track(page, 2).click()
  await expectPlaying(page, 2)
  await page.locator('#playlist-rehearse').click()
  await expect(page.locator('#last')).toBeVisible()
  await page.clock.fastForward(10_200)
  await expect(page.locator('#greeting')).toBeVisible()
  await expect.poll(() => audio(page).evaluate(node => node.currentTime)).toBeGreaterThan(19.9)
  await expect(audio(page)).toHaveJSProperty('playbackRate', 1)
}

test('rehearsal keeps playing past the old timeout, including a long clock jump, until the exit is tapped', async ({ page }) => {
  await reachHighlight(page)
  const exit = page.getByRole('button', {name:'미리듣기 종료'})
  const before = await audio(page).evaluate(node => node.currentTime)
  const plays = await attempts(page)
  await page.clock.fastForward(60_000)
  await expect(page.locator('#greeting')).toBeVisible()
  await expectPlaying(page, 2)
  await expect.poll(() => audio(page).evaluate(node => node.currentTime)).toBeGreaterThan(before + .1)
  expect(await attempts(page)).toBe(plays)
  await expect(exit).toBeInViewport()
  await exit.click()
  await expect(page.locator('#board')).toBeVisible()
  await expect(audio(page)).toHaveJSProperty('paused', true)
  await expect(page.locator('#greeting')).toBeHidden()
})

test('automatic next song, pause and natural end leave the celebration open until Escape', async ({page}) => {
  await reachHighlight(page)
  const finish = () => audio(page).evaluate(node => { node.currentTime = node.duration - .08 })
  await finish()
  await expectPlaying(page, 1)
  await expect(page.locator('#greeting')).toBeVisible()
  await page.locator('#playlist-open').click()
  await page.locator('#ny-auto').click()
  await page.locator('#playlist-play').click()
  await expect(audio(page)).toHaveJSProperty('paused', true)
  await page.clock.fastForward(20_000)
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await expect(page.locator('#greeting')).toBeVisible()
  await page.locator('#playlist-open').click()
  await page.locator('#playlist-play').click()
  await expectPlaying(page, 1)
  await page.locator('#playlist-close').click()
  await finish()
  await expect(audio(page)).toHaveJSProperty('ended', true)
  await page.clock.fastForward(120_000)
  await expect(page.locator('#greeting')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#board')).toBeVisible()
})

test('the real final takes over from a music greeting and clears rehearsal playback', async ({page}) => {
  await reachHighlight(page)
  const now = await page.evaluate(() => Date.now())
  await page.clock.fastForward(Date.parse('2026-12-31T14:59:52Z') - now)
  await expect(page.locator('#last')).toBeVisible()
  await expect(page.locator('#preview')).toBeHidden()
  await expect(audio(page)).toHaveJSProperty('paused', true)
  await page.clock.fastForward(9_000)
  await expect(page.locator('#greeting')).toBeVisible()
  await expect(page.locator('#preview')).toBeHidden()
})

test('an armed late join seeks to the live position, rewinds a lead, then crosses midnight at normal speed', async ({ page }) => {
  await open(page)
  await track(page, 1).click()
  await expectPlaying(page, 1)
  await page.locator('#playlist-play').click()
  await expect(audio(page)).toHaveJSProperty('paused', true)
  const now = await page.evaluate(()=>Date.now())
  await page.clock.fastForward(Date.parse('2026-12-31T14:59:51Z') - now)
  await page.locator('#playlist-arm').click()
  await expectPlaying(page, 1)
  const drift = () => audio(page).evaluate((node, cue) => Math.abs(
    node.currentTime - (cue + (Date.now() - Date.parse('2027-01-01T00:00:00+09:00')) / 1000)
  ), tracks[0].cue)
  await expect.poll(drift).toBeLessThan(.3)
  await audio(page).evaluate(node => { node.currentTime += 3 })
  await expect.poll(drift).toBeLessThan(.3)
  await page.clock.fastForward(9_000)
  await expect(page.locator('#greeting')).toBeVisible()
  await expect.poll(drift).toBeLessThan(.3)
  await expect(audio(page)).toHaveJSProperty('playbackRate', 1)
})

test('a late clock response after disarming cannot cancel or move the rehearsal', async ({ page }) => {
  await open(page)
  await track(page, 1).click()
  await expectPlaying(page, 1)
  let release
  const delayed = new Promise(resolve => { release = resolve })
  await page.route('**/api/playlist/time', async route => {
    await delayed
    const nowMs = await page.evaluate(() => Date.now() - 5000)
    await route.fulfill({ json:{ nowMs } })
  })
  const request = page.waitForRequest('**/api/playlist/time')
  await page.locator('#playlist-arm').click()
  await request
  await page.locator('#playlist-arm').click()
  await page.locator('#playlist-rehearse').click()
  await expect(page.locator('#last')).toBeVisible()
  const response = page.waitForResponse('**/api/playlist/time')
  release()
  await response
  await page.clock.fastForward(1100)
  await expect(page.locator('#last')).toBeVisible()
  await expectPlaying(page, 1)
  const at = await audio(page).evaluate(node => node.currentTime)
  expect(at).toBeGreaterThan(6)
  expect(at).toBeLessThan(10)
  await page.keyboard.press('Escape')
})

test('lyrics leave the dial, exit and footer in the viewport through rotation', async ({ page }) => {
  await open(page)
  await track(page,1).click()
  await expectPlaying(page,1)
  await expect(page.locator('#stage')).toHaveAttribute('data-captioning','')
  await page.locator('#playlist-close').click()
  const sizes = [[1440,904],[1280,720],[390,844],[375,667],[320,568],[844,390],[568,270]]
  async function inspect(phase) {
    for(const [width,height] of sizes) {
      await page.setViewportSize({width,height})
      await page.waitForFunction(() => window.innerHeight === document.documentElement.clientHeight)
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
      const [stage, content, line, control] = await page.evaluate(p =>
        ['#stage', p === 'clock' ? '#board' : p === 'ring' ? '#final' : '#greeting', '#ny-caption', '#preview'].map(selector=>{
          const r = document.querySelector(selector).getBoundingClientRect()
          return [r.top,r.bottom]
        }),phase)
      const name = phase + ' at ' + width
      expect(stage[1],name).toBeLessThanOrEqual(height + 1)
      expect(content[1],name).toBeLessThanOrEqual(line[0] + 1)
      expect(line[1],name).toBeLessThanOrEqual(control[0] + 1)
      expect(control[1],name).toBeLessThanOrEqual(height + 1)
    }
  }
  await inspect('clock')
  await page.setViewportSize({width:1280,height:900})
  await page.locator('#playlist-open').click()
  await page.locator('#playlist-rehearse').click()
  await expect(page.locator('#last')).toBeVisible()
  await inspect('ring')
  await page.clock.fastForward(16_000)
  await expect(page.locator('#greeting')).toBeVisible()
  await inspect('celebrate')
})

test('saved mobile tile position leaves the music exit tappable after the dial disappears', async ({page}) => {
  await page.setViewportSize({width:320, height:568})
  await page.evaluate(() => localStorage.setItem('countdown.playlist.positions.v2', JSON.stringify({'playlist-open':[.25,.67]})))
  await page.reload()
  await reachHighlight(page)
  await page.clock.fastForward(20_000)
  await page.getByRole('button', {name:'미리듣기 종료'}).click({timeout:5000})
  await expect(page.locator('#board')).toBeVisible()
  await expect(audio(page)).toHaveJSProperty('paused', true)
})
