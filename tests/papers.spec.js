import { test, expect } from '@playwright/test'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { rolldown } from 'rolldown'

// Each run uses throwaway SQLite Durable Objects. Only the Google identity
// provider is substituted. The actual mesh/rolling HTTP handlers run in workerd.
const domain = 'https://newyear.rhee.life'
const compatibilityDate = '2026-12-17'
async function newRuntime() {
  const build = await rolldown({input:'worker/index.js', external:['cloudflare:workers']})
  const {output} = await build.generate({format:'esm'})
  await build.close()
  return new Miniflare(convertV4MiniflareOptions({cf:false, workers:[
  {
    name:'years-counting', compatibilityDate, modules:true,
    script:output[0].code,
    durableObjects:{STORAGE:{className:'RollingBoard',useSQLite:true}},
    serviceBindings:{MAIL:{name:'test-provider', entrypoint:'Provider'}},
  },
  {
    name:'test-provider', compatibilityDate, modules:true,
    script:`
      import {WorkerEntrypoint} from 'cloudflare:workers'
      export class Provider extends WorkerEntrypoint {
        perform(credential, action) {
          if (action.op !== 'status' || !credential) return null
          const revision = credential.toUpperCase()
          if (action.expected && action.expected !== revision) return null
          return {revision,subject:credential}
        }
      }
      export default {fetch(){return new Response(null,{status:404})}}
    `,
  },
]}))
}
test.use({ reducedMotion:'reduce', serviceWorkers:'block' })
test.beforeEach(({baseURL}) => { expect(new URL(baseURL).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/) })

async function connect(page, mf, person) {
  const session = {actor:person, requests:[]}
  await page.routeWebSocket(/.*/, () => {})
  await page.route('**/api/**', async route => {
    const req = route.request()
    const url = new URL(req.url())
    session.requests.push(req.url())
    // A logged-out provider returns to the same first-party route as a guest.
    if (url.pathname === '/api/mesh/login') {
      expect(url.search).toBe('?return=rolling&prompt=none')
      return route.fulfill({status:303,headers:{Location:'/rolling/?mesh=guest'}})
    }
    const headers = {Origin:domain, 'Sec-Fetch-Site':'same-origin'}
    if (session.actor) headers.Cookie = '__Host-202627=' + session.actor.repeat(43)
    for (const k of ['x-mesh-revision','content-type']) if (req.headers()[k]) headers[k] = req.headers()[k]
    const result = await mf.dispatchFetch(domain + url.pathname + url.search,
      {method:req.method(),headers,body:req.postData() || undefined,redirect:'manual'})
    const body = await result.text()
    await route.fulfill({status:result.status,contentType:'application/json',body})
  })
  return session
}

test('create a private paper, write in ink, accept links and codes, rotate and revisit across accounts', async ({page,context}) => {
  test.setTimeout(90000)
  const mf = await newRuntime()
  try {
    const a = await connect(page,mf,'a')
    await page.setViewportSize({width:390,height:844})
    await page.goto('/rolling/#create')
    await page.fill('#paperInput','우리 반의 2027')
    await page.click('#submitPaper')
    await expect(page.locator('#invitation')).toBeVisible()
    const code = await page.locator('#code').textContent()
    const link = await page.inputValue('#link')
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/)
    expect(link).toBe(domain + '/rolling/#join=' + code)
    const paper = new URL(page.url()).hash
    expect(paper).toMatch(/^#paper=/)
    await page.keyboard.press('Escape')
    await page.click('#write')
    const text = '새해에도 좋은 일만 가득하길!\n'.repeat(19).trim()
    await page.fill('textarea', text)
    await page.getByRole('button',{name:'바탕체'}).click()
    await page.click('.ink-toggle')
    await page.locator('.ink-canvas').scrollIntoViewIfNeeded()
    const {x,y,width,height} = await page.locator('.ink-canvas').boundingBox()
    await page.mouse.move(x+width/4,y+height/3)
    await page.mouse.down()
    await page.mouse.move(x+width/2,y+height/2,{steps:12})
    await page.mouse.up()
    await page.click('#publish')
    await expect(page.locator('#notes .ink-image')).toBeVisible()
    const friend = await context.newPage()
    const b = await connect(friend,mf,'b')
    await friend.goto('/rolling/' + paper)
    await expect(friend.locator('#publicTitle')).toBeVisible()
    await expect(friend.locator('#write')).toBeEnabled()
    await expect(friend.locator('#notes')).not.toContainText('가득하길')
    await friend.goto('/rolling/' + new URL(link).hash)
    await expect(friend.locator('#paperInput')).toHaveValue(code)
    await friend.click('#submitPaper')
    await expect(friend.locator('#activePaper')).toHaveText('우리 반의 2027')
    await expect(friend.locator('#share')).toBeHidden()
    await friend.click('#notes .memo')
    await expect(friend.locator('#message')).toHaveAttribute('data-note-font','serif')
    await expect(friend.locator('#message')).toHaveText(text)
    await expect(friend.locator('#message .ink-image')).toHaveCount(1)
    await expect(friend.locator('#act')).toHaveText('신고하기')
    await friend.keyboard.press('Escape')
    await friend.click('#write')
    await friend.click('.ink-toggle')
    await friend.click('.ink-canvas')
    await friend.click('#publish')
    await expect(friend.locator('#notes .ink-image')).toHaveCount(2)
    await page.reload()
    await expect(page.locator('#notes .ink-image')).toHaveCount(2)
    await page.click('#share')
    page.once('dialog',d => d.accept())
    await page.click('#rotate')
    await expect(page.locator('#code')).not.toHaveText(code)
    const updated = await page.inputValue('#link')
    const other = await context.newPage()
    const c = await connect(other,mf,'c')
    await other.goto('/rolling/#join')
    await other.fill('#paperInput',code.toLowerCase().replaceAll('-',''))
    await other.click('#submitPaper')
    await expect(other.locator('#setup [role=alert]')).toContainText('새 코드')
    await other.fill('#paperInput',updated)
    await other.click('#submitPaper')
    await expect(other.locator('#notes .ink-image')).toHaveCount(2)
    await friend.goto('/rolling/#boards')
    await friend.locator('#paperList button').click()
    await expect(friend.locator('#notes .ink-image')).toHaveCount(2)
    expect([...a.requests,...b.requests,...c.requests].some(url => url.includes(code))).toBe(false)
    b.actor = null
    await friend.reload()
    await expect(friend.locator('#access')).toBeVisible()
    await expect(friend.locator('#notes')).not.toContainText('가득하길')
    await expect(friend.locator('#notes .ink-image')).toHaveCount(0)
    await friend.close()
    await other.close()
  } finally { await mf.dispose() }
})

test('invitation survives silent SSO, explicit login and callback without forwarding the code', async ({page}) => {
  const code='ABCD-EFGH-JKLM-NPQR'
  let member=false, n=0
  await page.routeWebSocket(/.*/, () => {})
  await page.route('**/api/mesh/session', r => r.fulfill({json:{signedIn:member,enabled:true,revision:member?'A'.repeat(43):null}}))
  await page.route('**/api/mesh/login**', r => {
    expect(r.request().url()).not.toContain(code)
    member = ++n === 2
    return r.fulfill({status:303,headers:{Location:'/rolling/?mesh='+(member?'ready':'guest')}})
  })
  await page.route('**/api/rolling*', r => r.fulfill({json:{sheet:1,last:1,notes:[]}}))
  await page.goto('/rolling/#join=' + code,{waitUntil:'commit'})
  await page.click('#access a.login')
  await expect(page.locator('#paperInput')).toHaveValue(code)
  await expect(page).toHaveURL(/\/rolling\/$/)
  expect(n).toBe(2)
  expect(await page.evaluate(() => sessionStorage.getItem('rolling.afterSignIn'))).toBeNull()
})
