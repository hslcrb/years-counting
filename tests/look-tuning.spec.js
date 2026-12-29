import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { defaultLook } from '../src/look-format.js'

test('tuning, text stickers and fine controls survive a 320px reload, reset undo and a portable file', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.locator('#customize').click()
  await page.locator('[data-tab=tuning]').click()
  const stage = page.locator('#stage')
  await page.locator('[data-tune=surface][value=wire]').click()
  await page.locator('#tune-radius').fill('29.5')
  await page.locator('#tune-radius').press('ArrowRight')
  await expect(page.getByRole('spinbutton', { name: '모서리 둥글기 직접 입력' })).toHaveValue('29.6')
  await page.getByText('시계 배치', { exact: true }).click()
  await page.locator('[data-tune=layout][value=arch]').click()
  await page.getByRole('spinbutton', { name: '시계 크기 직접 입력' }).fill('87')
  await expect(page.locator('#board')).toHaveCSS('scale', '0.87')
  await page.getByText('무늬와 효과', { exact: true }).click()
  await page.locator('[data-tune=pattern][value=grid]').click()
  await expect(stage).toHaveAttribute('data-pattern', 'grid')
  const pane = page.locator('#look-panes')
  expect(await pane.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  await page.locator('[data-tab=stickers]').click()
  await page.locator('#add-lettering').click()
  await page.locator('#sticker-text').fill('우리의 새해 🎉')
  await page.locator('#sticker-color').fill('#fecc12')
  await page.locator('#sticker-opacity').fill('81')
  await page.locator('#sticker-angle').fill('-13.5')
  await page.locator('#sticker-size').fill('15')
  const text = page.locator('.decal.letter-sticker span')
  await expect(text).toHaveCSS('opacity', '0.81')
  await expect(text).toHaveCSS('color', 'rgb(254, 204, 18)')
  await page.locator('[data-tab=files]').click()
  const download = page.waitForEvent('download')
  await page.locator('#export-look').click()
  const file = await readFile(await (await download).path())
  const data = JSON.parse(file)
  expect(data.tuning).toEqual({ surface: 'wire', layout: 'arch', radius: 29.6, boardScale: 87, pattern: 'grid' })
  expect(data.stickers[0]).toMatchObject({ src: 'text', text: '우리의 새해 🎉', opacity: 81, angle: -13.5, size: 15 })
  await expect(page.locator('#look-status')).toContainText('저장됨')
  await page.reload()
  await expect(text).toHaveText('우리의 새해 🎉')
  await expect(stage).toHaveAttribute('data-surface', 'wire')
  await page.locator('#customize').click()
  await page.locator('[data-tab=tuning]').click()
  await page.locator('#clear-tuning').click()
  await expect(stage).not.toHaveClass(/tuned/)
  await expect(text).toBeVisible()
  await page.locator('#look-undo').click()
  await expect(stage).toHaveAttribute('data-layout', 'arch')
  await page.locator('[data-tab=files]').click()
  const load = buffer => page.locator('#import-look').setInputFiles({
    name: 'look.nylook.json', mimeType: 'application/json', buffer,
  })
  await load(Buffer.from(JSON.stringify(defaultLook())))
  await expect(stage).not.toHaveClass(/tuned/)
  await expect(text).toHaveCount(0)
  await load(file)
  await expect(stage).toHaveAttribute('data-pattern', 'grid')
  await expect(text).toHaveText('우리의 새해 🎉')
})

test('a shared snapshot previews and restores the tuning, lettering stays plain text', async ({ page }) => {
  const id = crypto.randomUUID()
  const look = {
    ...defaultLook(),
    tuning: { surface: 'flat', radius: 35, pattern: 'stripe', layout: 'zigzag' },
    stickers: [{ src: 'text', text: '2027 <3', color: '#ffccee', x: 21, y: 13, size: 16, angle: -12, flip: false }],
  }
  await page.route('**/api/presets/' + id, route => route.fulfill({
    json: { id, name: '우리의 새해', created: Date.now(), look },
  }))
  await page.goto('/?preset=' + id)
  await expect(page.locator('#workshop .postcard .letter-sticker')).toHaveText('2027 <3')
  await expect(page.locator('#workshop .postcard')).toHaveAttribute('data-layout', 'zigzag')
  await page.locator('#apply-preset').click()
  await expect(page.locator('#stage')).toHaveAttribute('data-surface', 'flat')
  await expect(page.locator('.decal.letter-sticker')).toHaveText('2027 <3')
})
