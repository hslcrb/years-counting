import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const gif = 'R0lGODlhAQABAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAAAAAACwAAAAAAQABAAACAkQBACH5BAAAAAAALAAAAAABAAEAgAAA/wAAAAICRAEAOw=='
const title = '20살 생일 축하한다 얘들아 ㅋ 🎂'
const tab = (page, name) => page.locator('[data-tab="' + name + '"]').click()
const saved = page => expect(page.locator('#look-status')).toContainText('저장됨')

async function visit(page, baseURL, unexpected) {
  // Never let this client-only feature publish a test file, even on a production run.
  const origin = new URL(baseURL).origin
  await page.route(/^https?:/, route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin || (url.pathname.startsWith('/api/') && url.pathname + url.search !== '/api/asked/board') || request.method() !== 'GET' ||
        url.href.includes(encodeURIComponent(title))) {
      unexpected.push([request.method(), url.origin, url.pathname])
      return route.abort()
    }
    return route.continue()
  })
  await page.routeWebSocket('**/api/**', socket => {
    // Entering the site opens a public chat now. Only the anonymous handshake and
    // heartbeat may leave that socket, even while importing a private design.
    const path = new URL(socket.url()).pathname
    if (path !== '/api/rooms/public/socket') unexpected.push(['WebSocket', path])
    socket.onMessage(raw => {
      const data = JSON.parse(raw)
      if (data.type === 'ping' && Object.keys(data).length === 1) return
      if (data.type !== 'identify' || !/^[0-9a-f-]{36}$/.test(data.key) ||
          data.archive !== true || Object.keys(data).length !== 3) unexpected.push(['frame', data.type])
    })
    socket.send(JSON.stringify({ type: 'hello', messages: [], count: 1 }))
  })
  await page.goto(baseURL)
  await page.locator('#customize').click()
  await tab(page, 'type')
  await expect(page.locator('#look-title')).toHaveValue('')
}

async function editTitle(page) {
  await page.locator('#look-title').fill(title)
  await expect(page.locator('#personal-title')).toHaveText(title)
  await saved(page)
}

async function exportFile(page) {
  await tab(page, 'files')
  const download = page.waitForEvent('download')
  await page.locator('#export-look').click()
  const file = await download
  expect(file.suggestedFilename()).toMatch(/\.nylook\.json$/)
  return readFile(await file.path())
}

async function importFile(page, buffer) {
  await tab(page, 'files')
  await page.locator('#import-look').setInputFiles({ name: 'look.nylook.json', mimeType: 'application/json', buffer })
}

async function checkMedia(page) {
  await expect(page.locator('#personal-title')).toHaveText(title)
  await expect(page.locator('#sticker-layer .decal img')).toHaveJSProperty('naturalWidth', 1)
  await expect.poll(() => page.evaluate(() =>
    Array.from(document.fonts).some(face => face.family === 'MyCountdown' && face.status === 'loaded')
  )).toBe(true)
}

test('one downloaded file restores a real font and animated GIF in an unrelated mobile profile', async ({ page, browser, baseURL }) => {
  const unexpected = []
  const font = await readFile(new URL('../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', import.meta.url))
  await visit(page, baseURL, unexpected)
  await editTitle(page)
  await page.locator('#load-font').setInputFiles({ name: 'inter.woff2', mimeType: 'font/woff2', buffer: font })
  await expect.poll(() => page.evaluate(() => document.fonts.check('20px MyCountdown') &&
    Array.from(document.fonts).some(face => face.family === 'MyCountdown'))).toBe(true)
  await tab(page, 'stickers')
  await page.locator('#add-sticker').setInputFiles({ name: 'spark.gif', mimeType: 'image/gif', buffer: Buffer.from(gif, 'base64') })
  await checkMedia(page)
  await saved(page)
  const file = await exportFile(page)
  const source = JSON.parse(file)
  expect(source.title).toBe(title)
  expect(source.font).toBe('custom')
  expect(source.customFont).toBe('data:font/woff2;base64,' + font.toString('base64'))
  expect(source.stickers[0].src).toBe('data:image/gif;base64,' + gif)
  await page.locator('#look-done').click()
  await page.reload()
  await checkMedia(page)

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } })
  try {
    await visit(mobile, baseURL, unexpected)
    await expect(mobile.locator('#sticker-layer .decal')).toHaveCount(0)
    await importFile(mobile, file)
    await checkMedia(mobile)
    await saved(mobile)
    expect(JSON.parse(await exportFile(mobile))).toEqual(source)
  } finally {
    await mobile.close()
  }
  expect(unexpected).toEqual([])
})

test('deleting this test profile’s IndexedDB erases the local design and one import restores it', async ({ page, baseURL }) => {
  const unexpected = []
  await visit(page, baseURL, unexpected)
  await editTitle(page)
  const file = await exportFile(page)
  await page.locator('#look-done').click()
  await page.reload()
  await expect(page.locator('#personal-title')).toHaveText(title)
  // Only the disposable Playwright profile is touched. The open DB closes on versionchange.
  await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase('years-counting-looks')
    request.onsuccess = () => resolve()
    request.onblocked = request.onerror = () => reject(new Error('IndexedDB clear failed'))
  }))
  await page.reload()
  await page.locator('#customize').click()
  await tab(page, 'type')
  await expect(page.locator('#look-title')).toHaveValue('')
  await importFile(page, file)
  await expect(page.locator('#personal-title')).toHaveText(title)
  await saved(page)
  await page.reload()
  await expect(page.locator('#personal-title')).toHaveText(title)
  expect(unexpected).toEqual([])
})

test('a remote asset is rejected before fetching it or overwriting an existing design', async ({ page, baseURL }) => {
  const unexpected = []
  await visit(page, baseURL, unexpected)
  await editTitle(page)
  const before = JSON.parse(await exportFile(page))
  const malicious = { ...before, title: '교체되면 안 되는 문구', background: 'https://example.invalid/background.gif' }
  await importFile(page, Buffer.from(JSON.stringify(malicious)))
  await expect(page.locator('#look-feedback')).toContainText(/이미지|형식|실패|지원하지|없어요/)
  await expect(page.locator('#personal-title')).toHaveText(title)
  expect(JSON.parse(await exportFile(page))).toEqual(before)
  await page.reload()
  await expect(page.locator('#personal-title')).toHaveText(title)
  expect(unexpected).toEqual([])
})
