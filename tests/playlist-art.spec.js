import { readdirSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { tracks } from '../worker/playlist-catalog.js'

test.use({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width: 1280, height: 900 } })

const files = readdirSync(new URL('../public/art/', import.meta.url))
const artwork = new Map(files.filter(file => /^\d+\.(?:jpg|png|webp|svg)$/.test(file))
  .map(file => [Number(file.split('.')[0]), '/art/' + file]))
const selected = tracks.find(track => track.id === 12)

// Keep the real catalog and browser media controls. All audio requests receive
// zero-valued mono PCM, including range probes and seeks after a track change.
function serveSilence(route, duration) {
  const rate = 8000
  const bytes = Math.round(rate * duration) * 2
  const wav = Buffer.alloc(44 + bytes)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + bytes, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(bytes, 40)
  const range = route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)
  const start = Number(range?.[1] || 0)
  const end = Math.min(Number(range?.[2] || wav.length - 1), wav.length - 1)
  const headers = { 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' }
  if (start > end) return route.fulfill({ status: 416, headers: { 'Content-Range': 'bytes */' + wav.length } })
  if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + wav.length
  return route.fulfill({ status: range ? 206 : 200, headers, contentType: 'audio/wav', body: wav.subarray(start, end + 1) })
}

const rows = page => page.locator('#playlist-list [data-track]:visible')
const row = (page, id) => page.locator('#playlist-list [data-track="' + id + '"]')

async function open(page) {
  await page.locator('#playlist-open').click()
  await expect(page.locator('#playlist-panel')).toBeVisible()
  await expect(page.locator('#playlist-like')).toBeVisible()
}

test.beforeEach(async ({ page, baseURL }) => {
  const { origin, hostname } = new URL(baseURL)
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(hostname)
  await page.clock.install({ time: new Date('2026-12-31T14:30:00Z') })
  await page.routeWebSocket(/.*/, () => {})
  await page.route(/^https?:/, async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin || request.method() !== 'GET') return route.abort()
    if (url.pathname === '/api/playlist') return route.fulfill({ json: { tracks } })
    if (url.pathname === '/api/playlist/time') {
      return route.fulfill({ json: { nowMs: await page.evaluate(() => Date.now()) } })
    }
    const id = url.pathname.match(/^\/api\/playlist\/(\d+)$/)?.[1]
    const track = id && tracks.find(track => track.id === Number(id))
    if (track) return serveSilence(route, track.duration)
    if (url.pathname.startsWith('/api/') || request.resourceType() === 'media') return route.abort()
    return route.continue()
  })
  await page.goto('/')
  await open(page)
})

test('all 71 rows decode the local artwork for their own numeric ID', async ({ page }) => {
  expect(tracks).toHaveLength(71)
  await expect(rows(page)).toHaveCount(tracks.length)
  const images = await rows(page).evaluateAll(nodes => Promise.all(nodes.map(async node => {
    const id = Number(node.dataset.track)
    const img = node.querySelector('img')
    if (!img) throw Error('Missing artwork for track ' + id)
    // Request offscreen lazy images too. A 200 HTML fallback must fail decoding.
    img.loading = 'eager'
    await img.decode()
    return { id, src: img.getAttribute('src'), width: img.naturalWidth, height: img.naturalHeight }
  })))
  expect(images.map(image => image.id)).toEqual(tracks.map(track => track.id))
  for (const { id, src, width, height } of images) {
    expect(src, 'artwork for track ' + id).toBe(artwork.get(id))
    expect(Math.min(width, height), src).toBeGreaterThanOrEqual(64)
  }
  await expect(page.locator('#playlist-audio')).toHaveJSProperty('paused', true)
})

test('artist search, current-track like, favorites and removal survive a full reload', async ({ page }) => {
  const search = page.locator('#playlist-query')
  const like = page.locator('#playlist-like')
  const favorites = page.locator('#playlist-favorites')
  await search.fill(selected.artist)
  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, selected.id)).toContainText(selected.title)
  await row(page, selected.id).click()
  await expect(page.locator('#playlist-audio')).toHaveAttribute('src', '/api/playlist/' + selected.id)
  await search.clear()
  await expect(rows(page)).toHaveCount(tracks.length)
  await expect(like).toHaveAttribute('aria-pressed', 'false')
  await like.click()
  await expect(like).toHaveAttribute('aria-pressed', 'true')
  await favorites.click()
  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, selected.id)).toBeVisible()

  // Playwright routing disables the HTTP cache. Reload creates a fresh app
  // instance, so this cannot pass just because React retained its local state.
  await page.reload()
  await open(page)
  if (await favorites.getAttribute('aria-pressed') !== 'true') await favorites.click()
  await expect(rows(page)).toHaveCount(1)
  await row(page, selected.id).click()
  await expect(like).toHaveAttribute('aria-pressed', 'true')
  await like.click()
  await expect(rows(page)).toHaveCount(0)

  await page.reload()
  await open(page)
  if (await favorites.getAttribute('aria-pressed') === 'true') await favorites.click()
  await expect(rows(page)).toHaveCount(tracks.length)
  await row(page, selected.id).click()
  await expect(like).toHaveAttribute('aria-pressed', 'false')
})

test('next and previous update the cover stack, and keyboard sliders change the paused media', async ({ page }) => {
  const audio = page.locator('#playlist-audio')
  const stack = page.locator('#playlist-stack')
  const seek = page.getByRole('slider', { name: '재생 위치', exact: true })
  const volume = page.getByRole('slider', { name: '음량', exact: true })
  await expect(stack).toBeVisible()
  for (const [button, item] of [['next', tracks[1]], ['prev', tracks[0]]]) {
    await page.locator('#playlist-' + button).click()
    await expect(audio).toHaveAttribute('src', '/api/playlist/' + item.id)
    await expect(audio).toHaveJSProperty('paused', false)
    await expect(stack.locator('img[src="' + artwork.get(item.id) + '"]').first()).toBeVisible()
  }
  await page.locator('#playlist-play').click()
  await expect(audio).toHaveJSProperty('paused', true)
  const before = await audio.evaluate(node => ({ time: node.currentTime, volume: node.volume }))
  const position = Number(await seek.getAttribute('aria-valuenow'))
  const level = Number(await volume.getAttribute('aria-valuenow'))
  await seek.press('ArrowRight')
  await expect.poll(async () => Number(await seek.getAttribute('aria-valuenow'))).toBeGreaterThan(position)
  await expect.poll(() => audio.evaluate(node => node.currentTime)).toBeGreaterThan(before.time)
  await volume.press('ArrowLeft')
  await expect.poll(async () => Number(await volume.getAttribute('aria-valuenow'))).toBeLessThan(level)
  await expect.poll(() => audio.evaluate(node => node.volume)).toBeLessThan(before.volume)
  await expect(audio).toHaveJSProperty('paused', true)
  await expect(page.locator('#playlist-arm')).toHaveAttribute('aria-pressed', 'false')
})

test('a horizontal swipe changes song and the volume thumb follows its value', async ({ page }) => {
  const sleeve = page.locator('#playlist-stack .pl-sleeve:not([inert])')
  const box = await sleeve.boundingBox()
  const start = box.x + box.width * .7, y = box.y + box.height * .6
  await page.mouse.move(start, y)
  await page.mouse.down()
  await page.mouse.move(start - 120, y, { steps: 10 })
  await page.mouse.up()
  await expect(page.locator('#playlist-title')).toHaveText(tracks[1].title)
  const volume = page.locator('#playlist-volume')
  const bounds = await volume.boundingBox()
  const thumb = await volume.getByRole('slider').boundingBox()
  expect(Math.abs((thumb.x + thumb.width / 2 - bounds.x) / bounds.width - .8)).toBeLessThan(.07)
})

for (const [width, height] of [[320, 568], [390, 844], [568, 270], [844, 390]]) {
  test('player controls stay reachable at ' + width + '×' + height, async ({ page }) => {
    await page.setViewportSize({ width, height })
    for (const id of ['close', 'like', 'play', 'arm', 'rehearse', 'query', 'favorites']) {
      const button = page.locator('#playlist-' + id)
      await expect(button).toBeInViewport()
      await expect.poll(() => button.evaluate(el => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(x + width / 2, y + height / 2))
      })).toBe(true)
    }
    await expect(row(page, 1)).toBeInViewport()
    await page.locator('#playlist-close').click()
    await expect(page.locator('#open-chat')).toBeVisible()
  })
}
