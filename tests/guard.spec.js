import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

const gif = 'R0lGODlhAQABAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAAAAAACwAAAAAAQABAAACAkQBACH5BAAAAAAALAAAAAABAAEAgAAA/wAAAAICRAEAOw=='
const local = url => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)
const entry = (page, caption) => page.locator('#messages .entry').filter({ hasText: caption })

test('drag, copy/paste and reattach reuse one live GIF, never a URL or second upload', async ({ page }) => {
  test.slow() // Clipboard, download and five messages share one disposable invitation.
  const frames = []
  page.on('websocket', socket => {
    if (!socket.url().includes('/api/rooms/')) return
    socket.on('framesent', ({ payload }) => {
      const packet = JSON.parse(payload)
      if (packet.type === 'chat') frames.push(packet)
    })
  })
  await page.route(/^https:\/\/www\.youtube(?:-nocookie)?\.com\//, route => route.abort())
  await page.goto('/')
  const room = await page.evaluate(async () => {
    const response = await fetch('/api/rooms', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ videoId: 'AKcsJqkcRP0' }),
    })
    return (await response.json()).room
  })
  expect(room).toMatch(/^[a-f0-9-]{36}$/)
  await page.goto('/?room=' + room)
  await expect(page.locator('#members')).toContainText('1명')
  const message = page.locator('#message')
  const draft = page.locator('#draft-image')
  const caption = '움짤 ' + crypto.randomUUID()
  const original = entry(page, caption)
  const thumb = original.locator('.thumbnail')
  const zoom = page.locator('#zoom')
  const send = async text => {
    await message.fill(text)
    await page.locator('#send').click()
    await expect(entry(page, text)).toBeVisible()
    await expect(draft).toBeHidden()
  }
  try {
    await page.locator('#file').setInputFiles({ name: 'example.gif', mimeType: 'image/gif', buffer: Buffer.from(gif, 'base64') })
    await expect(draft).toBeVisible()
    await send(caption)
    await expect(thumb.locator('img')).toHaveJSProperty('naturalWidth', 1)
    const url = await thumb.locator('img').getAttribute('src')
    const mediaId = url.split('/').at(-1)
    await thumb.click()
    await expect(zoom).toBeVisible()
    await expect(zoom.locator('img')).toHaveJSProperty('naturalWidth', 1)
    await zoom.locator('img').click()
    await expect(zoom).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(zoom).toBeHidden()
    await expect(thumb).toBeFocused()
    await thumb.click()
    await page.mouse.click(2, 2)
    await expect(zoom).toBeHidden()
    await message.fill('원래 쓰던 말')
    await thumb.locator('img').dragTo(message)
    await expect(message).toHaveValue('원래 쓰던 말')
    await expect(draft).toHaveAttribute('src', url)
    await expect(page.locator('#chat')).not.toHaveClass(/dragging-photo/)
    await send('드래그')
    await thumb.click()
    await expect(zoom.locator('img')).toHaveJSProperty('naturalWidth', 1)
    const download = page.waitForEvent('download')
    await zoom.locator('.photo-save').click()
    const originalFile = await download
    expect(originalFile.suggestedFilename()).toMatch(/\.gif$/)
    expect(await readFile(await originalFile.path())).toEqual(Buffer.from(gif, 'base64'))
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await zoom.locator('.photo-copy').click()
    await expect(zoom.locator('.photo-status')).toContainText('복사했어요')
    await zoom.locator('form button').click()
    await message.focus()
    await page.keyboard.press('Control+v')
    await expect(draft).toHaveAttribute('src', url)
    await expect(message).toHaveValue('')
    await send('붙여넣기')
    await thumb.click()
    await zoom.locator('.photo-use').click()
    await expect(draft).toHaveAttribute('src', url)
    await send('다시 첨부')
    expect(frames[0].image).toBe('data:image/gif;base64,' + gif)
    expect(frames.slice(1)).toEqual(['드래그', '붙여넣기', '다시 첨부'].map(text => ({ type: 'chat', text, mediaId })))
    // Two animations can share the red first frame but have different second
    // frames. Only an explicit, still matching copy authorizes choosing one.
    const variant = Buffer.from(gif, 'base64')
    variant[80] = 255
    await page.locator('#file').setInputFiles({ name: 'variant.gif', mimeType: 'image/gif', buffer: variant })
    await expect(draft).toBeVisible()
    await send('두 번째 파일')
    const other = entry(page, '두 번째 파일').locator('.thumbnail')
    await expect(other.locator('img')).toHaveJSProperty('naturalWidth', 1)
    const otherUrl = await other.locator('img').getAttribute('src')
    expect(otherUrl).not.toEqual(url)
    await other.click()
    await expect(zoom.locator('img')).toHaveJSProperty('naturalWidth', 1)
    await zoom.locator('.photo-copy').click()
    await expect(zoom.locator('.photo-status')).toContainText('복사했어요')
    await zoom.locator('form button').click()
    await message.focus()
    await page.keyboard.press('Control+v')
    await expect(draft).toHaveAttribute('src', otherUrl)
    await page.locator('#draft button').click()
    await page.evaluate(() => document.dispatchEvent(new Event('copy')))
    await message.focus()
    await page.keyboard.press('Control+v')
    await expect(draft).toHaveAttribute('src', /^data:image\//)
    await page.locator('#draft button').click()
    await original.locator('.delete').click()
    await expect(original).toBeHidden()
    await page.reload()
    const remaining = entry(page, '다시 첨부')
    await expect(remaining.locator('img')).toHaveAttribute('src', url)
    await expect(remaining.locator('img')).toHaveJSProperty('naturalWidth', 1)
    await page.locator('.chat-privacy').click()
    await expect(remaining.locator('img')).toHaveCount(0)
    const requests = []
    page.on('request', request => { if (request.url().includes('/media/')) requests.push(request.url()) })
    await page.reload()
    await expect(remaining.locator('.unavailable')).toHaveText('사진을 가렸어요')
    expect(requests).toEqual([])
    await page.locator('.chat-privacy').click()
    await expect(remaining.locator('img')).toHaveJSProperty('naturalWidth', 1)
  } finally {
    const deletes = page.locator('#messages .mine .delete')
    for (let left = await deletes.count(); left; left--) {
      await deletes.first().click()
      await expect(deletes).toHaveCount(left - 1)
    }
  }
})

test('public abuse and duplicate sends are rejected, reports hide only for the reporter before quorum', async ({ page, browser, baseURL }) => {
  test.skip(!local(baseURL), 'Never post to the deployed public room')
  const reader = await browser.newPage()
  const caption = '정치와 종교에 대해 서로 존중해요 ' + crypto.randomUUID()
  try {
    for (const client of [page, reader]) {
      await client.goto(baseURL)
      expect(local(client.url())).toBeTruthy()
      await expect(client.locator('#members')).toHaveClass(/online/)
    }
    const message = page.locator('#message')
    await message.fill('너 같은 쓰레기')
    await message.press('Enter')
    await expect(page.locator('#chat-error')).toContainText('비하')
    await expect(message).toHaveValue('너 같은 쓰레기')
    await expect(entry(reader, '너 같은 쓰레기')).toHaveCount(0)
    await message.fill(caption)
    await message.press('Enter')
    const received = entry(reader, caption)
    await expect(received).toBeVisible()
    await message.fill(caption + '!')
    await message.press('Enter')
    await expect(page.locator('#chat-error')).toContainText('같은 글')
    await expect(received).toHaveCount(1)
    await received.locator('.mute').click()
    await reader.reload()
    await expect(reader.locator('.chat-restore')).toBeVisible()
    await expect(received).toBeHidden()
    await reader.locator('.chat-restore').click()
    await received.locator('.report').click()
    await reader.getByRole('button', { name: '신고하고 숨기기' }).click()
    await expect(received).toBeHidden()
    await reader.reload()
    await expect(reader.locator('#members')).toHaveClass(/online/)
    await expect(received).toBeHidden()
    await expect(entry(page, caption)).toBeVisible()
  } finally {
    const original = entry(page, caption)
    if (await original.isVisible()) await original.locator('.delete').click()
    await reader.close()
  }
})
