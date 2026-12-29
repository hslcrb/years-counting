import { expect, test } from '@playwright/test'

// Exercise real browser origins and real Worker sockets, simulating only the video stream.
async function player(page) {
  await page.route('https://www.youtube-nocookie.com/embed/**', route => route.fulfill({
    contentType: 'text/html',
    body: `<script>
      const log = []
      const reply = (event, info) => parent.postMessage(JSON.stringify({ id: 'monitor', event, info }), '*')
      const action = (state, currentTime) => {
        reply('infoDelivery', { playerState: state, currentTime })
        reply('onStateChange', state)
      }
      onmessage = ({ data }) => {
        const message = JSON.parse(data)
        if (message.event === 'listening') {
          reply('initialDelivery', { playerState: 5, currentTime: 0, duration: 7200 })
          reply('onReady')
        } else if (message.event === 'command') {
          log.push([message.func, ...message.args])
          if (message.func === 'playVideo') action(1, 0)
          if (message.func === 'pauseVideo') action(2, 0)
        }
      }
    </script>`,
  }))
}

const frame = page => page.frameLocator('#monitor iframe').locator('body')
const commands = page => frame(page).evaluate(() => log)
const control = (page, state, seconds) => frame(page).evaluate((_, [s, t]) => action(s, t), [state, seconds])

test('desktop host, mobile follower, private link, live resume, VOD paused join and video change', async ({ page: host, browser, context }) => {
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await Promise.all([player(host), player(guest)])
  await context.grantPermissions(['clipboard-write', 'clipboard-read'])
  await host.goto('/')
  await host.locator('#broadcast-room').click()
  await host.locator('#video-url').fill('https://example.org/live/AKcsJqkcRP0')
  await host.locator('#video-form button').click()
  await expect(host.locator('#pick-error')).toContainText('확인')
  await host.locator('[data-camera=AKcsJqkcRP0]').click()
  await expect(host.locator('#switch-video')).toBeVisible()
  await expect(host.locator('#playback')).toContainText('모두')
  await host.locator('#invite').click()
  const invite = await host.evaluate(() => navigator.clipboard.readText())
  expect(invite).toBe(host.url())
  expect([...new URL(invite).searchParams.keys()]).toEqual(['room'])
  await guest.goto(invite)
  await expect(guest.locator('#playback')).toContainText('기다리는')
  await expect(guest.locator('#message')).toBeInViewport()
  await expect(guest.locator('#monitor iframe')).toBeInViewport()
  await control(host, 1, 1700000)
  await expect.poll(() => commands(guest)).toContainEqual(['playVideo'])
  await expect.poll(() => commands(guest)).toContainEqual(['seekTo', 7200, true])
  await control(host, 2, 1700010)
  await expect.poll(() => commands(guest)).toContainEqual(['pauseVideo'])
  await control(host, 1, 1700010)
  await expect.poll(async () => (await commands(guest)).filter(([name]) => name === 'seekTo')).toHaveLength(2)
  await host.locator('#switch-video').click()
  await host.locator('#video-url').fill('https://youtu.be/sEz3W2gRyao?si=test')
  await host.locator('#video-form button').click()
  for (const page of [host, guest]) {
    await expect(page.locator('#monitor iframe')).toHaveAttribute('src', /embed\/sEz3W2gRyao\?/)
  }
  await expect(host.locator('#playback')).toContainText('모두')
  await control(host, 2, 17)
  await expect.poll(() => commands(guest)).toContainEqual(['seekTo', 17, true])
  await guest.reload()
  await expect(guest.locator('#playback')).toContainText('기다리는')
  await expect.poll(() => commands(guest)).toContainEqual(['pauseVideo'])
  expect(await commands(guest)).toContainEqual(['seekTo', 17, true])
  await guest.locator('#chat-close').click()
  await expect(guest.locator('#chat')).toBeHidden()
  await guest.locator('#toggle-chat').click()
  await expect(guest.locator('#message')).toBeInViewport()
  await host.reload()
  await expect(host.locator('#switch-video')).toBeVisible()
  await host.locator('#leave').click()
  await expect(host.locator('#board')).toBeVisible()
  await expect(host.locator('#monitor iframe')).toHaveCount(0)
  await guest.close()
})
