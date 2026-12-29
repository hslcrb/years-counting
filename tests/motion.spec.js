import { expect, test } from '@playwright/test'

for (const reducedMotion of ['reduce', 'no-preference']) {
  test(`intro digit reels respect ${reducedMotion} and settle on live values`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion })
    await page.addInitScript(() => {
      window.reelCount = 0
      const watch = new MutationObserver(changes => {
        for (const change of changes) {
          for (const el of change.addedNodes) {
            if (el.classList?.contains('reel')) window.reelCount++
          }
        }
      })
      watch.observe(document, { subtree: true, childList: true })
    })
    await page.goto('/')
    await expect(page.locator('#board')).toBeVisible()
    expect(await page.evaluate(() => window.reelCount)).toBe(reducedMotion === 'reduce' ? 0 : 4)
    await expect(page.locator('.reel')).toHaveCount(0)
    const ms = page.locator('.column:last-child .base')
    const initial = await ms.innerText()
    await expect(ms).not.toHaveText(initial)
  })
}
