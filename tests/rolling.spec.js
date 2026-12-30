import { test, expect } from '@playwright/test'

test.use({reducedMotion:'reduce', serviceWorkers:'block'})

test.beforeEach(async ({ page, baseURL }) => {
  expect(new URL(baseURL).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/)
  await page.routeWebSocket(/.*/, () => {})
  await page.route('**/api/mesh/session', route => route.fulfill({json:{signedIn:false}}))
})

test('guest can read, change scale and reach Google login from an empty seat', async ({ page }) => {
  await page.route('**/api/rolling*', route => route.fulfill({json:{sheet:1, last:1, notes:[]}}))
  await page.goto('/rolling/')
  await expect(page.locator('#notes button')).toHaveCount(12)
  await page.click('#larger')
  await expect(page.locator('#scale')).toHaveText('125%')
  await page.click('#scale')
  await page.locator('#notes button').first().click()
  await expect(page.locator('#access .login')).toHaveAttribute('href','/api/mesh/login?return=rolling')
  await page.keyboard.press('Escape')
  for (const [width, height] of [[320,568],[390,844],[568,270],[1366,820]]) {
    await page.setViewportSize({width,height})
    await expect(page.locator('#write')).toBeInViewport()
    await expect.poll(() => page.evaluate(() => document.body.scrollWidth)).toBe(width)
  }
})

test('place, read, rediscover and remove a note under a single session revision', async ({ page }) => {
  const revision = 'A'.repeat(43), notes = []
  const auth = route => expect(route.request().headers()['x-mesh-revision']).toBe(revision)
  await page.route('**/api/mesh/session', route => route.fulfill({json:{signedIn:true, revision}}))
  await page.route('**/api/rolling*', async route => {
    if (route.request().method() === 'POST') {
      auth(route)
      const {key, ...note} = route.request().postDataJSON()
      notes.push({...note,id:'one',created:Date.now()})
      return route.fulfill({status:201,json:{id:'one'}})
    }
    return route.fulfill({json:{sheet:1,last:1,notes}})
  })
  await page.route('**/api/rolling/mine', route => {
    auth(route)
    return route.fulfill({json:{notes}})
  })
  await page.route('**/api/rolling/one', route => {
    auth(route)
    expect(route.request().method()).toBe('DELETE')
    notes.length = 0
    return route.fulfill({json:{ok:true}})
  })
  await page.goto('/rolling/?mesh=ready')
  await expect(page.locator('#mine')).toBeVisible()
  await page.locator('[data-seat="7"]').click()
  await page.locator('textarea').fill('안녕, 2027년!')
  await page.locator('[name=from]').fill('별')
  await page.getByRole('radio', { name:'민트' }).check()
  await page.click('#publish')
  await expect(page.locator('[data-seat="7"]')).toContainText('안녕, 2027년!')
  await expect(page.locator('[data-seat="7"]')).toHaveAttribute('data-color','mint')
  await page.reload()
  await page.click('#mine')
  await page.locator('#owned button').click()
  await expect(page.locator('#message')).toHaveText('안녕, 2027년!')
  page.once('dialog', dialog => dialog.accept())
  await page.click('#act')
  await expect(page.locator('#reader')).toBeHidden()
  await expect(page.locator('[data-seat="7"]')).toHaveClass('empty')
})

test('first guest visit checks SSO once and never loops on the guest return', async ({ page }) => {
  let requests = 0
  await page.route('**/api/mesh/session', r => r.fulfill({json:{signedIn:false,enabled:true}}))
  await page.route('**/api/rolling*', r => r.fulfill({json:{sheet:1, last:1, notes:[]}}))
  await page.route('**/api/mesh/login**', r => {
    expect(new URL(r.request().url()).search).toBe('?return=rolling&prompt=none')
    requests++
    return r.fulfill({status:303,headers:{Location:'/rolling/?mesh=guest'}})
  })
  await page.goto('/rolling/',{waitUntil:'commit'})
  await expect.poll(()=>requests).toBe(1)
  await expect(page.locator('#notes button')).toHaveCount(12)
  await expect(page).toHaveURL(/\/rolling\/$/)
  await page.reload()
  await expect(page.locator('#write')).toBeEnabled()
  expect(requests).toBe(1)
})

test('the countdown header fits its pane and the account panel links to the shared rolling page', async ({ page }) => {
  await page.route('**/api/**', r=>r.abort())
  await page.goto('/')
  const account = page.locator('[data-mesh-account]')
  await expect(account.locator('svg')).toBeVisible()
  await expect(page.locator('.rolling-link')).toHaveAttribute('href','/rolling/')
  await expect(page.locator('#brand-name')).toBeEmpty()
  for (const [width,height] of [[320,568],[375,740],[390,844],[568,270],[891,620],[1366,820]]) {
    await page.setViewportSize({width,height})
    const fit = await page.evaluate(()=>{
      const brand = document.getElementById('brand-name')
      const right = document.querySelector('#stage > header').getBoundingClientRect().right
      return ['','소중한 사람들과 함께 맞는 우리의 새해'].every(name=>{
        brand.textContent = name
        const items = document.querySelectorAll('#brand-name,.rolling-link,.actions button')
        let edge = 0
        return Array.from(items).every(item=>{
          const box = item.getBoundingClientRect()
          if (!box.width) return item===brand && !name || item.hidden
          if (box.left < edge || box.right > right || (item!==brand && box.width<32)) return false
          edge = box.right
          return true
        })
      })
    })
    expect(fit, 'toolbar at '+width).toBe(true)
  }
  await account.click()
  const link = page.locator('[data-mesh-rolling]')
  await expect(link).toHaveAttribute('href','https://newyear.rhee.life/rolling/')
  await expect(link).toBeVisible()
})
