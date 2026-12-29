import { expect, test } from '@playwright/test'

test('sound only plays after consent, intensifies for the finale and stops when muted', async ({ page }) => {
  await page.addInitScript(() => {
    window.effects = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      const samples = this.buffer.getChannelData(0)
      const peak = samples.reduce((max, x) => Math.max(max, Math.abs(x)), 0)
      window.effects.push({ peak, duration: this.buffer.duration })
      return start.apply(this, args)
    }
  })
  const jump = iso => page.clock.setFixedTime(new Date('2026-12-31T' + iso + 'Z'))
  await jump('14:59:45')
  await page.goto('/')
  const sound = page.getByRole('button', { name: '효과음' })
  await expect(sound).toHaveAttribute('aria-pressed', 'false')
  await jump('14:59:46')
  await expect(page.getByRole('timer')).toHaveAttribute('aria-label', /14초/)
  expect(await page.evaluate(() => window.effects)).toHaveLength(0)
  await sound.click()
  await expect(sound).toHaveAttribute('aria-pressed', 'true')
  const count = () => page.evaluate(() => window.effects.length)
  await expect.poll(count).toBe(1)
  await jump('14:59:47')
  await expect.poll(count).toBe(2)
  await jump('14:59:55')
  await expect.poll(count).toBe(3)
  await jump('15:00:00')
  await expect.poll(count).toBe(4)
  const [, tick, final, fireworks] = await page.evaluate(() => window.effects)
  expect(tick.peak).toBeGreaterThan(0)
  expect(final.peak).toBeGreaterThan(tick.peak)
  expect(fireworks.duration).toBeGreaterThan(final.duration)
  expect(fireworks.peak).toBeGreaterThan(0)
  await sound.click()
  await expect(sound).toHaveAttribute('aria-pressed', 'false')
  await jump('15:00:31')
  await expect(page.getByRole('timer')).toBeVisible()
  expect(await count()).toBe(4)
})

test('fullscreen toggles and tracks an exit through the browser', async ({ page }) => {
  await page.goto('/')
  const fullscreen = page.getByRole('button', { name: '전체 화면' })
  await fullscreen.click()
  await expect(fullscreen).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true)
  await fullscreen.click()
  await expect(fullscreen).toHaveAttribute('aria-pressed', 'false')
  await fullscreen.click()
  await expect(fullscreen).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => document.exitFullscreen())
  await expect(fullscreen).toHaveAttribute('aria-pressed', 'false')
})

test('unsupported fullscreen is omitted from the toolbar', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(document, 'fullscreenEnabled', { value: false })
  })
  await page.goto('/')
  await expect(page.locator('#fullscreen')).toBeHidden()
})

test('share uses the native sheet with the public URL', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.share = async data => { window.shared = data }
  })
  await page.goto('/?preview=1')
  await page.getByRole('button', { name: '공유하기' }).click()
  expect(await page.evaluate(() => window.shared?.url)).toBe('https://newyear.rhee.life/')
})

test('without native sharing, the canonical link goes to the clipboard', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?preview=1')
  await page.evaluate(() => Object.defineProperty(navigator, 'share', { value: undefined }))
  await page.getByRole('button', { name: '공유하기' }).click()
  await expect(page.locator('#notice[role=status]')).toContainText('복사')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://newyear.rhee.life/')
})

test('a blocked clipboard still shows a link to copy by hand', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined })
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
  })
  await page.goto('/')
  await page.getByRole('button', { name: '공유하기' }).click()
  await expect(page.locator('#notice[role=status]')).toContainText('https://newyear.rhee.life/')
})
