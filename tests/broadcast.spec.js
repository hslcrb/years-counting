import { test, expect } from '@playwright/test'

const kbs = 'UCcQTRi69dsVYHN3exePtZ1A'
const sbs = 'UCkinYTS9IHqOEwR1Sze2JTw'
const kbsFeed = 'https://news.kbs.co.kr/youtube/youtubeLiveInformation.json'
const sbsFeed = 'https://api-gw.sbsdlab.co.kr/v1/news_front_api/live/live_list'
const player = page => page.locator('#broadcast iframe')
const item = (channelId, videoId, title, liveBroadcastContent = 'live') => ({
  id: { videoId }, snippet: { channelId, title, liveBroadcastContent },
})
const listing = (route, ...items) => route.fulfill({
  json: { items }, headers: { 'Access-Control-Allow-Origin': '*' },
})

async function visit(page) {
  const requests = []
  await page.route('https://www.youtube-nocookie.com/embed/**', route => {
    requests.push(route.request().url())
    return route.fulfill({ contentType: 'text/html', body: '<p>Player</p>' })
  })
  await page.goto('/')
  await expect(page.locator('#watch')).toHaveCount(0)
  await expect(player(page)).toHaveCount(0)
  expect(requests).toEqual([])
  await page.locator('#broadcast').scrollIntoViewIfNeeded()
  await expect(player(page)).toHaveAttribute('src', /embed\/AKcsJqkcRP0\?/)
  await expect(player(page)).toBeInViewport()
}

test('scroll opens one live player, arrows change channels and room dialog receives the selected official video', async ({ page }) => {
  await page.route(kbsFeed, route => listing(route,
    item(sbs, 'fakeOther01', '제야의 종'),
    item(kbs, 'notvalid_id&foo=bar', '카운트다운'),
    item(kbs, 'upcoming001', '제야의 종', 'upcoming'),
    item(kbs, 'checkTest00', '테스트 카운트다운'),
    item(kbs, 'news0000001', '24시간 뉴스'),
    item(kbs, 'countdown01', '제야의 종 타종 행사'),
  ))
  await page.route(sbsFeed, route => listing(route,
    item(sbs, 'other000001', '기자간담회'),
    item(sbs, 'news0000002', 'SBS NEWS LIVE 24'),
  ))
  await visit(page)
  await page.keyboard.press('ArrowRight')
  await expect(player(page)).toHaveAttribute('src', /embed\/OCfFNf1oUFo\?/)
  await page.locator('#broadcast-next').click()
  await expect(player(page)).toHaveAttribute('src', /embed\/countdown01\?/)
  await page.locator('#broadcast-room').click()
  await expect(page.locator('#video-url')).toHaveValue('https://youtu.be/countdown01')
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('#broadcast h2')).toHaveText('KBS 뉴스')
  await page.keyboard.press('Escape')
  await page.locator('[data-station="3"]').click()
  await expect(player(page)).toHaveAttribute('src', /embed\/news0000002\?/)
  await page.keyboard.press('ArrowRight')
  await expect(player(page)).toHaveAttribute('src', /embed\/AKcsJqkcRP0\?/)
  await expect(page.locator('[data-station="0"]')).toBeFocused()
  await page.locator('#broadcast-prev').click()
  await expect(page.locator('#broadcast h2')).toHaveText('SBS 뉴스')
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(player(page)).toHaveCount(0)
})

test('an offline broadcaster offers a retry, and a slow station cannot replace the chosen camera', async ({ page }) => {
  let available = false
  await page.route(kbsFeed, route => available ? listing(route, item(kbs, 'live0000001', 'KBS 뉴스')) : route.abort())
  const gate = Promise.withResolvers()
  await page.route(sbsFeed, async route => {
    await gate.promise
    await listing(route, item(sbs, 'live0000002', 'SBS 뉴스'))
  })
  await visit(page)
  await page.locator('[data-station="2"]').click()
  await expect(page.locator('.tv-standby')).toContainText('가져오지 못했어요')
  await expect(page.locator('.tv-meta a')).toHaveAttribute('href', /^https:\/\/news.kbs.co.kr\//)
  available = true
  await page.getByRole('button', { name: '다시 연결' }).click()
  await expect(player(page)).toHaveAttribute('src', /embed\/live0000001\?/)
  const pending = page.waitForRequest(sbsFeed)
  await page.locator('#broadcast-next').click()
  await pending
  await page.locator('[data-station="0"]').click()
  gate.resolve()
  await expect(player(page)).toHaveAttribute('src', /embed\/AKcsJqkcRP0\?/)
})

test('touch channel bar and player fit a narrow phone, a horizontal swipe advances the dial', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await visit(page)
  await expect(page.locator('#broadcast-next')).toBeInViewport()
  await expect(page.locator('#broadcast-prev')).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await page.locator('.tv-dial').evaluate(dial => {
    const start = new Touch({ identifier: 1, target: dial, clientX: 201, clientY: 315 })
    const end = new Touch({ identifier: 1, target: dial, clientX: 107, clientY: 318 })
    dial.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [start] }))
    dial.dispatchEvent(new TouchEvent('touchend', { bubbles: true, changedTouches: [end] }))
  })
  await expect(player(page)).toHaveAttribute('src', /embed\/OCfFNf1oUFo\?/)
})

test('a denied embed offers the direct video link, keeps the broadcaster link and accepts retry', async ({ page }) => {
  await page.route(kbsFeed, route => listing(route, item(kbs, 'live0000001', 'KBS 뉴스')))
  await visit(page)
  await page.locator('[data-station="2"]').click()
  await expect(player(page)).toHaveAttribute('src', /embed\/live0000001\?/)
  const signal = JSON.stringify({ id: 'broadcast', event: 'onError', info: 150 })
  await page.evaluate(signal => window.postMessage(signal, '*'), signal)
  await expect(player(page)).toHaveCount(1)
  await page.frameLocator('#broadcast iframe').locator('body').evaluate((_, signal) => parent.postMessage(signal, '*'), signal)
  await expect(page.locator('.tv-standby')).toContainText('재생할 수 없어요')
  await expect(player(page)).toHaveCount(0)
  await expect(page.locator('.tv-standby a')).toHaveAttribute('href', 'https://www.youtube.com/watch?v=live0000001')
  await expect(page.locator('.tv-meta a')).toHaveAttribute('href', /^https:\/\/news.kbs.co.kr\//)
  await page.getByRole('button', { name: '다시 연결' }).click()
  await expect(player(page)).toHaveAttribute('src', /embed\/live0000001\?/)
})
