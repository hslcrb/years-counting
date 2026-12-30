import { test, expect } from '@playwright/test'

test.use({ viewport:{width:390,height:740}, serviceWorkers:'block' })

test.beforeEach(async ({page,baseURL})=>{
  const {origin,hostname} = new URL(baseURL)
  expect(['127.0.0.1','localhost','[::1]']).toContain(hostname)
  await page.routeWebSocket(/.*/,()=>{})
  await page.route(/^https?:/,r=>{
    const url = new URL(r.request().url())
    return url.origin === origin && !url.pathname.startsWith('/api/') ? r.continue() : r.abort()
  })
})

test('reduced motion and a disabled effect leave the GPU asleep',async ({page})=>{
  const requests = []
  page.on('request',req=>{ if (req.url().includes('filaments.bin')) requests.push(req.url()) })
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto('/')
  await page.waitForSelector('#board')
  await page.evaluate(()=>document.dispatchEvent(new CustomEvent('look-effects',{detail:'off'})))
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.mouse.click(20,178)
  await expect(page.locator('#bloom')).toHaveCount(0)
  for (const id of ['#stars','#shells']) {
    const empty = await page.locator(id).evaluate(c=>!c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(Boolean))
    expect(empty).toBe(true)
  }
  expect(requests).toEqual([])
})

test('WebGL2 unavailability keeps the Canvas stars and click burst',async ({page})=>{
  await page.addInitScript(()=>{
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function(type,...rest) {
      if (type === 'webgl2') return null
      return original.call(this,type,...rest)
    }
  })
  await page.goto('/')
  const lit = id=>page.locator(id).evaluate(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(Boolean))
  await expect.poll(()=>lit('#stars')).toBe(true)
  await page.mouse.click(30,168)
  await expect.poll(()=>lit('#shells')).toBe(true)
  await expect(page.locator('#bloom')).toHaveCount(0)
  await page.emulateMedia({reducedMotion:'reduce'})
  await expect.poll(()=>lit('#shells')).toBe(false)
})
