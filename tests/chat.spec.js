import { expect, test } from '@playwright/test'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQMAAAAl21bKAAAAA1BMVEX/AAAZ4gk3AAAACklEQVQI12NgAAAAAgAB4iG8MwAAAABJRU5ErkJggg=='
const gif = 'R0lGODlhAQABAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAAAAAACwAAAAAAQABAAACAkQBACH5BAAAAAAALAAAAAABAAEAgAAA/wAAAAICRAEAOw=='

const entry = (page, caption) => page.locator('#messages .entry').filter({ hasText: caption })

async function sendImage(page, caption, type, data) {
  await page.locator('#file').setInputFiles({
    name: 'test.' + type, mimeType: 'image/' + type, buffer: Buffer.from(data, 'base64'),
  })
  await expect(page.locator('#draft-image')).toBeVisible()
  await page.locator('#message').fill(caption)
  await page.locator('#send').click()
  await expect(entry(page, caption)).toBeVisible()
  await expect(page.locator('#draft-image')).toBeHidden()
}

async function cleanup(page, captions) {
  for (const caption of captions) {
    const button = entry(page, caption).locator('.delete')
    if (await button.isVisible()) {
      await button.click()
      await expect(entry(page, caption)).toBeHidden()
    }
  }
}

test('an invitation shares room history and images without granting host controls', async ({ page: host, browser }) => {
  // A fresh context must have neither the host key nor the host's local mute list.
  const guest = await browser.newPage()
  const photo = '사진 ' + crypto.randomUUID()
  const animation = '움짤 ' + crypto.randomUUID()
  try {
    for (const page of [host, guest]) {
      await page.route(/^https:\/\/www\.youtube(?:-nocookie)?\.com\//, route => route.abort())
    }
    await host.goto('/')
    await host.locator('#broadcast-room').click()
    await host.locator('[data-camera="AKcsJqkcRP0"]').click()
    await expect(host).toHaveURL(/\?room=[a-f0-9-]{36}$/)
    await expect(host.locator('#switch-video')).toBeVisible()
    await expect(host.locator('#invite')).toBeVisible()
    const invitation = host.url()
    await sendImage(host, photo, 'png', png)

    await guest.goto(invitation)
    for (const page of [host, guest]) {
      await expect(page.locator('#members')).toContainText('2명')
      await expect(page.locator('#monitor iframe')).toHaveAttribute('src', /\/embed\/AKcsJqkcRP0\?/)
    }
    await expect(guest.locator('#switch-video')).toBeHidden()
    const receivedPhoto = entry(guest, photo)
    await expect(receivedPhoto.locator('img')).toHaveJSProperty('naturalWidth', 1)
    await expect(receivedPhoto.locator('.delete')).toBeHidden()
    await receivedPhoto.locator('img').dragTo(guest.locator('#message'))
    await expect(guest.locator('#draft-image')).toBeVisible()
    await receivedPhoto.locator('.mute').click()
    await expect(guest.locator('#draft-image')).toBeHidden()
    await guest.locator('.chat-restore').click()
    await expect(receivedPhoto.locator('img')).toHaveJSProperty('naturalWidth', 1)
    const mediaUrl = await receivedPhoto.locator('img').evaluate(img => img.currentSrc)
    const room = new URL(invitation).searchParams.get('room')
    expect(mediaUrl).toContain('/api/rooms/' + room + '/media/')
    await entry(host, photo).locator('.delete').click()
    await expect(receivedPhoto).toBeHidden()
    // Use the same HTTPS connection policy and origin as the visible image.
    expect(await guest.evaluate(async url => (await fetch(url, { cache: 'no-store' })).status, mediaUrl)).toBe(404)

    await sendImage(guest, animation, 'gif', gif)
    const receivedGif = entry(host, animation).locator('img')
    await expect(receivedGif).toHaveJSProperty('naturalWidth', 1)
    const received = await receivedGif.evaluate(async img => {
      const response = await fetch(img.currentSrc, { cache: 'no-store' })
      return Array.from(new Uint8Array(await response.arrayBuffer()))
    })
    expect(Buffer.from(received)).toEqual(Buffer.from(gif, 'base64'))
    await guest.reload()
    await expect(entry(guest, animation).locator('.delete')).toBeVisible()
    await entry(guest, animation).locator('.delete').click()
    await expect(entry(host, animation)).toBeHidden()
  } finally {
    await cleanup(host, [photo])
    await cleanup(guest, [animation])
    await guest.close()
  }
})

test('local public chat renders plain text and muting only affects the reader', async ({ page, browser, baseURL }) => {
  const local = url => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)
  test.skip(!local(baseURL), 'Never post to a deployed public room')
  const reader = await browser.newPage()
  const caption = '<b>새해</b> ' + crypto.randomUUID()
  try {
    for (const client of [page, reader]) {
      const sockets = []
      client.on('websocket', socket => sockets.push(socket.url()))
      await client.goto(baseURL)
      expect(local(client.url())).toBe(true)
      await expect.poll(() => sockets.some(url => new URL(url).pathname === '/api/rooms/public/socket')).toBe(true)
      expect(sockets.every(local)).toBe(true)
      await expect(client.locator('#message')).toBeEnabled()
    }
    await page.locator('#message').fill(caption)
    await page.locator('#message').press('Enter')
    const message = entry(reader, caption)
    await expect(message.locator('.content')).toHaveText(caption)
    await expect(message.locator('.content b')).toHaveCount(0)
    await message.locator('.mute').click()
    await expect(message).toBeHidden()
    await expect(entry(page, caption)).toBeVisible()
    await reader.locator('#chat-close').click()
    await expect(reader.locator('#message')).toBeHidden()
  } finally {
    await cleanup(page, [caption])
    await reader.close()
  }
})

test('replacing an attachment with a rejected file clears the previous image', async ({ page, baseURL }) => {
  test.skip(!['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname), 'Local file check')
  await page.goto('/')
  const file = page.locator('#file')
  await file.setInputFiles({ name: 'test.gif', mimeType: 'image/gif', buffer: Buffer.from(gif, 'base64') })
  await expect(page.locator('#draft-image')).toBeVisible()
  await file.setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('not an image') })
  await expect(page.locator('#chat-error')).not.toBeEmpty()
  await expect(page.locator('#draft-image')).toBeHidden()
  await expect(page.locator('#send')).toBeDisabled()
})
