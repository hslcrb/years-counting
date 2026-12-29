import { test, expect } from '@playwright/test'

test('private rights requests preserve the ticket across retries, and never reach the public board', async ({page,baseURL}) => {
  await page.setViewportSize({width:320,height:568})
  const sent = [], unexpected = []
  const origin = new URL(baseURL).origin
  await page.route('**/*', async route => {
    const req = route.request()
    const u = new URL(req.url())
    if (u.origin === origin && u.pathname === '/api/asked/support' && req.method() === 'POST') {
      const data = req.postDataJSON()
      sent.push(data)
      if (sent.length === 1) return route.abort()
      return route.fulfill({status:200,json:{ok:true,id:data.id}})
    }
    if (req.method() !== 'GET' || u.origin !== origin || u.pathname.startsWith('/api/')) {
      unexpected.push([req.method(),u.pathname])
      return route.abort()
    }
    return route.continue()
  })
  await page.goto('/privacy/#contact')
  const form = page.locator('#rights')
  const field = form.locator('textarea')
  await field.fill('가'.repeat(301))
  await form.locator('button').click()
  await expect(form).toContainText('300자')
  expect(sent).toHaveLength(0)
  const question = '삭제 요청 테스트'
  await field.fill(question)
  await form.locator('button').click()
  await expect(form).toContainText('다시 시도')
  await expect(field).toHaveValue(question)
  await form.locator('button').click()
  await expect(form).toContainText('접수 번호')
  expect(sent).toHaveLength(2)
  expect(sent[0]).toEqual({id:expect.stringMatching(/^[a-f0-9-]{36}$/),question})
  expect(sent[1]).toEqual(sent[0])
  await expect(field).toHaveValue('')
  for (const url of ['/privacy/','/terms/']) {
    await page.goto(url)
    await expect(page.locator('main h1')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  }
  expect(unexpected).toEqual([])
})
