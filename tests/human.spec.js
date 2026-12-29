import { expect, test } from '@playwright/test'

test('human answer disclosure and Korean question composition fit a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/ai/')
  const input = page.getByRole('textbox', { name: '질문' })
  const submit = page.getByRole('button', { name: '질문 보내기' })
  await expect(page.getByText('사람이 답해요')).toBeVisible()
  await expect(submit).toBeDisabled()
  await page.getByRole('button', { name: '새해 첫 곡' }).click()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue(/새해 첫 곡/)
  await input.fill('🎆'.repeat(300))
  await expect(submit).toBeEnabled()
  await input.fill('🎆'.repeat(301))
  await expect(submit).toBeDisabled()
  await input.fill('익명')
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await expect(input).toHaveValue('익명')
  await expect(page.locator('.home')).toHaveAttribute('href', '/')
  await expect(page.locator('footer a')).toHaveCount(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
})

test('isolated browsers ask, receive the next question, answer once, retrieve and delete', async ({ browser, page, baseURL }) => {
  test.skip(!['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseURL).hostname), 'Local exchange only')
  const reader = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 } })
  const question = '올해 꼭 이루고 싶은 소원이 있나요?'
  const answer = '새해에는 친구와 여행하고 싶어요!'
  page.on('dialog', dialog => dialog.accept())
  try {
    await page.goto('/ai/')
    const ready = reader.waitForResponse(async r => r.url().endsWith('/claim') && !(await r.json()).first)
    await reader.goto('/ai/#answer')
    await ready
    await page.getByRole('textbox', { name: '질문' }).fill(question)
    await page.getByRole('button', { name: '질문 보내기' }).click()
    await expect(page).toHaveURL(/\/ai\/#inbox$/)
    await expect(page.locator('article')).toContainText(question)
    await expect(page.locator('article')).toContainText('답장을 기다리고 있어요.')
    await expect(reader.locator('#incoming')).toHaveText(question, { timeout: 12000 })
    expect(await reader.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('one-reply:')).length)).toBe(0)
    await reader.reload()
    await expect(reader.locator('#incoming')).toHaveText(question)
    const input = reader.getByRole('textbox', { name: '답장' })
    await input.fill('https://example.com')
    await input.press('Enter')
    await expect(reader.getByRole('alert')).toContainText('외부 링크')
    await input.fill(answer)
    await input.press('Enter')
    await expect(reader.locator('#toast')).toHaveText('답장을 보냈어요.')
    await expect(reader.locator('#incoming')).toBeHidden()
    await expect(page.locator('article')).toContainText(answer, { timeout: 13000 })
    await page.reload()
    await expect(page.locator('article')).toContainText(answer)
    await page.getByRole('button', { name: '답장 신고' }).click()
    await expect(page.locator('article')).toContainText('신고한 답장')
    await expect(page.locator('article')).not.toContainText(answer)
    await page.getByRole('button', { name: '삭제' }).click()
    await expect(page.locator('#empty')).toBeVisible()
    await page.reload()
    await expect(page.locator('article')).toHaveCount(0)
  } finally {
    await reader.close()
    await page.evaluate(async () => {
      const { inbox } = await import('/human-inbox.js')
      for (const { id, key } of inbox()) {
        await fetch('/api/human/questions/' + id, { method: 'DELETE', headers: { Authorization: 'Bearer ' + key } })
      }
    })
  }
})

test('an expired lease keeps the draft read-only until the reader chooses a fresh question', async ({ page }) => {
  let claimed = 0
  await page.route('**/api/human/claim', route => {
    const now = Date.now()
    const job = { question: '익명 질문 ' + ++claimed, lease: crypto.randomUUID(), expires: now + 180000 }
    return route.fulfill({ json: { job, now } })
  })
  await page.route('**/api/human/answer', route => route.fulfill({ status: 409, json: { message: '마감' } }))
  await page.goto('/ai/#answer')
  await expect(page.locator('#incoming')).toHaveText('익명 질문 1')
  const input = page.getByRole('textbox', { name: '답장' })
  await input.fill('앞 질문에서 쓰던 답장')
  await input.press('Enter')
  await expect(input).not.toBeEditable()
  await expect(input).toHaveValue('앞 질문에서 쓰던 답장')
  await expect(page.getByRole('button', { name: '답장 보내기' })).toBeDisabled()
  await page.locator('#skip').click()
  await expect(page.locator('#incoming')).toHaveText('익명 질문 2')
  await expect(input).toBeEditable()
  await expect(input).toHaveValue('')
})
