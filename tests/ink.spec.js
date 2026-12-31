import { test, expect } from '@playwright/test'

// Isolate the real editor markup and styles from SSO and the live API.
// The rolling tests cover delivery to the server and switching boards.
test.use({ reducedMotion: 'reduce', serviceWorkers: 'block' })
test.beforeEach(async ({ page, baseURL }) => {
  expect(new URL(baseURL).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/)
  await page.route('**/radio.js*', r => r.fulfill({ contentType: 'text/javascript', body: '' }))
  await page.route('**/rolling/desk.js*', r => r.fulfill({
    contentType: 'text/javascript',
    body: `
      import { initInk, applyInk } from './ink.js'
      window.ink = initInk()
      window.display = applyInk
      document.querySelector('#editor').showModal()
    `,
  }))
  await page.goto('/rolling/')
  await expect(page.locator('.ink-toggle')).toBeVisible()
})

test('pen palette, point geometry, undo, clear, restored draft and empty editor reset', async ({ page }) => {
  await page.getByRole('button', { name: '둥근체' }).click()
  await page.getByRole('button', { name: '손글씨 추가' }).click()
  await page.getByRole('button', { name: '빨강' }).click()
  await page.getByRole('button', { name: '굵은 펜' }).click()
  const canvas = page.locator('.ink-canvas')
  const { x, y, width, height } = await canvas.boundingBox()
  await page.mouse.move(x + width / 2, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width + 8, y + height / 4, { steps: 8 })
  await page.mouse.up()
  const note = await page.evaluate(() => window.ink.value())
  expect(note.font).toBe('round')
  expect(note.ink).toHaveLength(1)
  const line = note.ink[0]
  expect(line.slice(0, 2)).toEqual([3, 2])
  expect(Math.abs(line[2] - 500) + Math.abs(line[3] - 500)).toBeLessThan(16)
  expect(line.at(-2)).toBe(1000)
  expect(line.slice(2).every(n => Number.isInteger(n) && n >= 0 && n <= 1000)).toBe(true)
  await expect(page.locator('#preview textarea')).toHaveJSProperty('required', false)
  await page.getByRole('button', { name: '한 획 되돌리기' }).click()
  await expect(page.locator('#preview textarea')).toHaveJSProperty('required', true)
  await page.getByRole('button', { name: '다시 그리기' }).click()
  await page.getByRole('button', { name: '손글씨 모두 지우기' }).click()
  expect(await page.evaluate(() => window.ink.value().ink)).toEqual([])
  await page.getByRole('button', { name: '한 획 되돌리기' }).click()
  await page.getByRole('button', { name: '손글씨 접기' }).click()
  expect(await page.evaluate(() => window.ink.value())).toEqual(note)
  await page.evaluate(() => document.querySelector('#compose').reset())
  expect(await page.evaluate(() => window.ink.value())).toEqual({ font: 'ink', ink: [] })
  await page.evaluate(value => window.ink.restore(value), note)
  await expect(canvas).toBeVisible()
  expect(await page.evaluate(() => window.ink.value())).toEqual(note)
})

test('all text styles load, inline drawing and old notes repaint without stale content', async ({ page }) => {
  for (const [name, font] of [['고딕체', 'sans'], ['바탕체', 'serif'], ['둥근체', 'round'], ['펜글씨', 'ink']]) {
    await page.getByRole('button', { name }).click()
    await expect(page.locator('#preview textarea')).toHaveAttribute('data-note-font', font)
  }
  for (const font of ['Rolling Batang', 'Rolling Jua']) {
    const faces = await page.evaluate(async name => {
      const loaded = await document.fonts.load('16px "' + name + '"', '봄')
      return loaded.map(face => face.status)
    }, font)
    expect(faces).toEqual(['loaded'])
  }
  await page.locator('.ink-toggle').click()
  for (const [width, height] of [[320, 568], [390, 844], [568, 280], [1366, 820]]) {
    await page.setViewportSize({ width, height })
    await expect(page.locator('.ink-canvas')).toBeVisible()
    expect(await page.locator('#editor').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  const message = page.locator('#message')
  await page.evaluate(() => {
    document.querySelector('#editor').close()
    document.querySelector('#reader').showModal()
    window.display(document.querySelector('#message'), { font: 'serif', text: '새해 인사', ink: [[1, 2, 500, 500]] })
  })
  await expect(message).toHaveText('새해 인사')
  await expect(message).toHaveAttribute('data-note-font', 'serif')
  expect(await message.locator('canvas').evaluate(c =>
    c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data[3])).toBeGreaterThan(0)
  await page.evaluate(() => window.display(document.querySelector('#message'), { text: '예전 쪽지' }))
  await expect(message).toHaveText('예전 쪽지')
  await expect(message.locator('canvas')).toHaveCount(0)
  await expect(message).toHaveAttribute('data-note-font', 'ink')
})

test.describe('touchscreen', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })
  test('finger tap makes a dot and hitting a drawing limit preserves the current work', async ({ page }) => {
    await page.locator('.ink-toggle').tap()
    const pad = page.locator('.ink-canvas')
    await pad.tap()
    const { ink } = await page.evaluate(() => window.ink.value())
    expect(ink).toHaveLength(1)
    expect(ink[0]).toHaveLength(4)
    for (const strokes of [Array(150).fill(ink[0]), [[0, 1, ...Array(8000).fill(500)]]]) {
      await page.evaluate(ink => window.ink.restore({ ink }), strokes)
      await pad.tap()
      await expect(page.locator('.ink-status')).toBeVisible()
      expect(await page.evaluate(() => window.ink.value().ink)).toEqual(strokes)
    }
  })
})
