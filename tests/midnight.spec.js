import { expect, test } from '@playwright/test'

async function visit(page, iso = '2026-12-31T14:58:47.877Z') {
  await page.clock.setFixedTime(new Date(iso))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/2027/)
}

test('cards display Seoul time down to the millisecond', async ({ page }) => {
  await visit(page)
  await expect(page.locator('.card .base')).toHaveText(['00', '00', '01', '12', '123'])
  await expect(page.getByRole('timer')).toHaveAttribute('aria-label', /1분 12초/)
  await page.clock.setFixedTime(new Date('2026-12-31T14:59:49.999Z'))
  await expect(page.locator('.card .base')).toHaveText(['00', '00', '00', '10', '001'])
})

test('the last second, celebration and next target survive long jumps', async ({ page }) => {
  await visit(page)
  const jump = timestamp => page.clock.setFixedTime(new Date(timestamp))
  await jump('2026-12-31T14:59:50Z')
  await expect(page.locator('#last')).toHaveText('10')
  await expect(page.locator('#millis')).toHaveText('10,000')
  await jump('2026-12-31T14:59:50.250Z')
  await expect(page.locator('#last')).toHaveText('10')
  await expect(page.locator('#millis')).toHaveText('9,750')
  await jump('2026-12-31T14:59:59.999Z')
  await expect(page.locator('#last')).toHaveText('1')
  await expect(page.locator('#millis')).toHaveText('1')
  await jump('2026-12-31T15:00:00Z')
  await expect(page.locator('main').getByText('새해 복 많이 받으세요!')).toBeVisible()
  await jump('2026-12-31T15:00:30Z')
  await expect(page.locator('h1')).toHaveText(/2028/)
  await expect(page.locator('.card .base')).toHaveText(['364', '23', '59', '30', '000'])
})

test('preview can be cancelled and never changes the live target', async ({ page }) => {
  await visit(page)
  const start = page.getByRole('button', { name: '마지막 10초 미리보기' })
  await start.click()
  await expect(page.locator('#last')).toHaveText('10')
  await page.keyboard.press('Escape')
  await expect(start).toBeVisible()
  await start.click()
  await page.clock.setFixedTime(new Date('2026-12-31T14:58:57.877Z'))
  await expect(page.locator('main').getByText('새해 복 많이 받으세요!')).toBeVisible()
  await page.getByRole('button', { name: '미리보기 종료' }).click()
  await expect(page.locator('.card .base')).toHaveText(['00','00','01','02','123'])
})

for (const [width, height] of [[320,568], [390,844], [844,390], [812,281], [568,270], [640,360], [768,1024], [1440,900]]) {
  test(`no overflow at ${width}×${height} with three-digit days`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await visit(page, '2026-03-11T05:06:27.112Z')
    await page.evaluate(() => document.fonts.ready)
    const bounds = await page.locator('.card, .unit, h1, #stage button:visible, footer').evaluateAll(els =>
      els.map(el => {
        const r = el.getBoundingClientRect()
        return [r.left, r.top, r.right, r.bottom]
      }))
    expect(bounds.length).toBeGreaterThanOrEqual(14)
    for (const [left, top, right, bottom] of bounds) {
      expect(Math.min(left, top, width - right, height - bottom)).toBeGreaterThanOrEqual(-1)
    }
    if (width <= 890) {
      const launcher = await page.locator('#open-chat').boundingBox()
      for (const item of await page.locator('.date-line, .under-clock a:visible, .below:visible').all()) {
        const box = await item.boundingBox()
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(width)
        if (width > height && height <= 580) {
          expect(box.x + box.width).toBeLessThanOrEqual(launcher.x)
        } else {
          expect(box.y + box.height).toBeLessThanOrEqual(launcher.y)
        }
      }
    }
    await expect(page.locator('.card .base').first()).toHaveText(/^\d{3}$/)
    await expect(page.getByRole('button', { name: '마지막 10초 미리보기' })).toBeInViewport()
  })
}

test('a tap launches a burst, reduced motion keeps a still sky', async ({ page }) => {
  await page.goto('/')
  async function pixels(id) {
    return page.locator(id).evaluate(canvas => {
      const {width, height} = canvas
      const rgba = canvas.getContext('2d').getImageData(0, 0, width, height).data
      for (let i = 3; i < rgba.length; i += 4) if (rgba[i]) return true
      return false
    })
  }
  await expect.poll(() => pixels('#stars')).toBe(true)
  await page.mouse.click(165,150)
  await expect.poll(() => pixels('#shells')).toBe(true)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.mouse.click(165,150)
  await expect.poll(() => pixels('#shells')).toBe(false)
  expect(await pixels('#stars')).toBe(true)
})
