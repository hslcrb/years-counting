// Record the deployed mobile interface without authenticating, publishing anything,
// or sending a media request. Use a silent PCM transport to cue the actual player.
import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { tracks } from '../worker/playlist-catalog.js'
import assert from 'node:assert/strict'

const origin = 'https://newyear.rhee.life',
  out = resolve(process.env.REEL_WORK || 'reel/.work', 'takes')
const dpr = 3,
  width = 432,
  height = 896
const midnight = Date.parse('2027-01-01T00:00:00+09:00')
const selected = tracks.find((t) => t.id === 40)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--mute-audio', '--disable-dev-shm-usage', '--disable-webgl'],
})
await mkdir(out, { recursive: true })
const silent = Buffer.alloc(44 + 2 * 8000 * Math.ceil(selected.duration))
silent.write('RIFF')
silent.writeUInt32LE(silent.length - 8, 4)
silent.write('WAVEfmt ', 8)
for (const [addr, n] of [
  [16, 16],
  [24, 8000],
  [28, 16000],
  [40, silent.length - 44],
])
  silent.writeUInt32LE(n, addr)
for (const [addr, n] of [
  [20, 1],
  [22, 1],
  [32, 2],
  [34, 16],
])
  silent.writeUInt16LE(n, addr)
silent.write('data', 36)
const notes = [
  '우리 올해도\n자주 보자!',
  '너의 모든 시작을\n응원해 ♡',
  '올해는 꼭 같이\n바다 보러 가자',
  '다들 건강하고\n행복하자!',
  '매일 좋은 일이\n하나씩 있길',
  '우리 이번엔\n진짜 여행 가자',
  '첫 곡은\n무조건 예술이야',
  '곧 보자!',
  '새해 복 많이\n받아 ♡',
]
const demo = notes.map((text, i) => ({
  seat: [0, 1, 2, 3, 5, 6, 8, 9, 10][i],
  from: ['나무', '하루', '바다', '윤', '겨울', '별', '봄', '달', '하늘'][i],
  text,
  color: ['lemon', 'blush', 'sky', 'mint', 'lilac'][i % 5],
}))
const meta = { width, height, dpr, source: origin, track: selected.id, cue: selected.cue, boxes: {} }
assert.equal(tracks.length, 71, 'Review the track counter before shooting')
assert.equal(selected.cue, 136.77, 'Check selected cue and update shot list before shooting')
async function snapshot(page, name, targets = [], clip) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  })
  for (const sel of targets) meta.boxes[name + ' ' + sel] = await page.locator(sel).first().boundingBox()
  await page.screenshot({ path: out + '/' + name + '.jpg', type: 'jpeg', quality: 97, clip })
}
async function open(path = '/') {
  const p = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: dpr,
    timezoneId: 'Asia/Seoul',
    locale: 'ko-KR',
    reducedMotion: 'reduce',
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  await p.addInitScript(() => sessionStorage.setItem('mesh-checked', '1'))
  await p.routeWebSocket(/.*/, () => {})
  await p.route('**/*', async (route) => {
    const req = route.request(),
      u = new URL(req.url()),
      s = u.pathname
    if (req.method() !== 'GET' || u.origin !== origin) return route.abort()
    if (s === '/api/mesh/session') return route.fulfill({ json: { signedIn: false, enabled: false } })
    if (s === '/api/rolling') return route.fulfill({ json: { sheet: 1, last: 1, notes: demo } })
    if (s === '/api/playlist/time') return route.fulfill({ json: { nowMs: midnight - 150000 } })
    if (s === '/api/playlist/40') {
      const [, a, b] = req.headers().range?.match(/^bytes=(\d+)-(\d*)$/) || []
      const i = Number(a || 0),
        j = b ? Number(b) : silent.length - 1
      return route.fulfill({
        status: a ? 206 : 200,
        headers: {
          'content-type': 'audio/wav',
          'accept-ranges': 'bytes',
          ...(a ? { 'content-range': 'bytes ' + i + '-' + j + '/' + silent.length } : {}),
        },
        body: silent.subarray(i, j + 1),
      })
    }
    if (s.startsWith('/api/') && !['/api/playlist', '/api/playlist/40/captions'].includes(s))
      return route.abort()
    return route.continue()
  })
  await p.clock.setFixedTime(new Date(midnight - 150000))
  await p.goto(origin + path, { waitUntil: 'domcontentloaded' })
  await p.waitForFunction(() => getComputedStyle(document.body).margin === '0px')
  return p
}
async function home() {
  const p = await open()
  await p.waitForSelector('#playlist-open')
  await p.waitForFunction(() => [...document.querySelectorAll('#year img')].every((n) => n.naturalWidth))
  await p.waitForTimeout(650)
  await snapshot(p, 'home', ['#playlist-open', '#board', '#year'])
  await p.click('#playlist-open')
  await p.waitForSelector('[data-track]')
  async function art() {
    await p.evaluate(async () =>
      Promise.all(
        [...document.querySelectorAll('#playlist-panel img')].map((n) => {
          n.loading = 'eager'
          return n.decode()
        }),
      ),
    )
    await p.waitForTimeout(260)
  }
  await art()
  await snapshot(p, 'music', [
    '#playlist-panel',
    '#playlist-list',
    '.ny-picks',
    '#playlist-query',
    '[data-track="64"]',
  ])
  await p.getByRole('tab', { name: '설렘' }).click()
  await art()
  await snapshot(p, 'love', ['[role=tab][aria-selected=true]'])
  const target = '[data-track="40"]'
  await p.locator(target).scrollIntoViewIfNeeded()
  await p.waitForTimeout(250)
  await snapshot(p, 'loveEnd', [target, '#playlist-list'])
  const list = await p
    .locator('#playlist-list')
    .evaluate((n) => ({ height: n.scrollHeight, top: n.scrollTop }))
  meta.scroll = list
  for (let i = 1; i <= 23; i++) {
    await p.locator('#playlist-list').evaluate(
      (n, v) => {
        n.scrollTop = v
      },
      Math.round((i * list.top) / 24),
    )
    await snapshot(p, 'scroll' + i, [], meta.boxes['music #playlist-list'])
  }
  await p.locator('#playlist-list').evaluate((n, v) => {
    n.scrollTop = v
  }, list.top)
  await p.locator(target).click()
  const marker = '[data-cue="136.77"]'
  await p.waitForSelector(marker)
  assert.equal(await p.locator(marker + ' span').textContent(), selected.title)
  // Keep only the song title legible in the video. Do not publish any lyric files.
  await p.addStyleTag({
    content: '.ny-singing span,#ny-verses button:not([data-cue="136.77"]) span{filter:blur(4px)}',
  })
  await p.waitForSelector('#playlist-audio', { state: 'attached' })
  await p.waitForFunction(() => document.getElementById('playlist-audio').readyState >= 2)
  await p.locator('#playlist-play').click()
  await p.locator('#playlist-stack img').evaluate((i) => i.decode())
  await snapshot(p, 'song', [
    '#playlist-stack',
    '#playlist-title',
    '#playlist-arm',
    '#playlist-cue',
    marker,
    '#ny-verses',
  ])
  await p.locator(marker).click()
  await p.waitForTimeout(220)
  await snapshot(p, 'cue', [marker])
  await p.click('#playlist-arm')
  await p.waitForFunction(() =>
    document.getElementById('playlist-status').textContent.includes('서버 시각'),
  )
  await snapshot(p, 'armed', ['#playlist-status', '#playlist-arm'])
  console.log('Live catalog, track selection and midnight button captured', meta.scroll)
  await p.close()
}
async function clock() {
  const p = await open()
  await p.waitForSelector('#playlist-open')
  await p.waitForTimeout(650)
  for (let i = 0; i <= 40; i++) {
    const ms = 150000 - Math.round((i * 1000) / 20)
    await p.clock.setFixedTime(new Date(midnight - ms))
    await p.waitForFunction(
      (s) => document.querySelector('.column:last-child .base span').textContent === s,
      String(ms % 1000).padStart(3, '0'),
    )
    await snapshot(p, 'board' + i)
  }
  for (let i = 0; i < 120; i++) {
    const ms = 4000 - Math.round((i * 1000) / 30)
    await p.clock.setFixedTime(new Date(midnight - ms))
    await p.waitForFunction(
      (v) => document.querySelector('#last').textContent === String(Math.ceil(v / 1000)),
      ms,
    )
    await snapshot(p, 'ring' + i, i === 0 ? ['#final', '#year'] : [])
  }
  await p.clock.setFixedTime(new Date(midnight + 50))
  await p.waitForSelector('#greeting')
  await snapshot(p, 'midnight', ['#greeting', '#year', '#playlist-open'])
  console.log('Captured clock and dial')
  await p.close()
}
async function paper() {
  const p = await open('/rolling/')
  await p.waitForSelector('#notes .memo')
  await p.waitForTimeout(500)
  await snapshot(p, 'paper', ['#notes', '#notes .memo', '#desk'])
  await p.close()
}
try {
  const tasks = { home, clock, paper }
  for (const key of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(tasks)) {
    meta.boxes = {}
    delete meta.scroll
    await tasks[key]()
    await writeFile(out + '/' + key + '.json', JSON.stringify(meta, null, 2))
  }
} finally {
  await browser.close()
}
