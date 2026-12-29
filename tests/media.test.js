import assert from 'node:assert/strict'
import test from 'node:test'
import { parseAttachment } from '../worker/media.js'
import { prepareAttachment } from '../src/attachment.js'

// 1x1 images, including two GIF frames and all three WebP containers.
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQMAAAAl21bKAAAAA1BMVEX/AAAZ4gk3AAAACklEQVQI12NgAAAAAgAB4iG8MwAAAABJRU5ErkJggg=='
const jpeg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=='
const webp = 'UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoBAAEAAgA0JaACdLoB+AADsAD+8MQL/yC5YXXI1/8gP+QH/ID/+PIAAAA='
const lossless = 'UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=='
const extended = 'UklGRkAAAABXRUJQVlA4WAoAAAAQAAAAAAAAAAAAQUxQSAIAAAAAAFZQOCAYAAAAMAEAnQEqAQABAAIANCWkAANwAP77/VAA'
const gif = 'R0lGODlhAQABAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAAAAAACwAAAAAAQABAAACAkQBACH5BAAAAAAALAAAAAABAAEAgAAA/wAAAAICRAEAOw=='

function url(type, bytes) {
  return `data:image/${type};base64,${bytes.toString('base64')}`
}

for (const [type, base64] of [
  ['jpeg', jpeg], ['png', png], ['webp', webp], ['webp', lossless], ['webp', extended], ['gif', gif],
]) {
  const bytes = Buffer.from(base64, 'base64')
  test(`parses ${type} (${bytes.length} bytes) and rejects truncation`, () => {
    assert.deepEqual(parseAttachment(url(type, bytes)), {
      mime: 'image/' + type, bytes: Uint8Array.from(bytes),
    })
    assert.throws(() => parseAttachment(url(type, bytes.subarray(0, -1))))
  })
}

test('accepts only canonical, size-limited base64 data URLs with matching image types', () => {
  for (const input of [
    null, {}, 'https://example.org/x.png', 'javascript:alert(1)',
    'data:image/svg+xml;base64,PHN2Zy8+', 'data:image/png;base64,PHN2Zy8+',
    'data:image/png;charset=utf-8;base64,' + png, 'data:image/png,' + png,
    'data:image/png;base64,' + jpeg, 'data:image/png;base64,' + png + '\n',
    'data:image/gif;base64,!', 'data:image/png;base64,' + png.slice(0, -2),
  ]) assert.throws(() => parseAttachment(input))
})

test('allows exactly 1 MiB and rejects one extra byte even when base64 lengths match', () => {
  const bytes = Buffer.from(gif, 'base64')
  function withComment(size) {
    const comment = Buffer.alloc(size - bytes.length, 0x2c) // Frame markers inside a comment are inert.
    comment.set([0x21, 0xfe])
    for (let i = 2; i < comment.length - 1; i += 256) comment[i] = Math.min(255, comment.length - i - 2)
    comment[comment.length - 1] = 0
    return url('gif', Buffer.concat([bytes.subarray(0, 19), comment, bytes.subarray(19)]))
  }
  assert.equal(parseAttachment(withComment(1024 ** 2)).bytes.length, 1024 ** 2)
  assert.throws(() => parseAttachment(withComment(1024 ** 2 + 1)))
})

test('rejects dimensions over 1280, out-of-bounds GIF frames and other animation formats', () => {
  for (const [type, fixture, offset, value] of [
    ['png', png, 16, 1], ['jpeg', jpeg, 96, 20], ['webp', webp, 27, 8],
    ['webp', extended, 20, 2], ['gif', gif, 7, 6], ['gif', gif, 51, 2],
  ]) {
    const bytes = Buffer.from(fixture, 'base64')
    bytes[offset] = value
    assert.throws(() => parseAttachment(url(type, bytes)), type)
  }
  const apng = Buffer.from(png, 'base64')
  apng.write('acTL', 37)
  assert.throws(() => parseAttachment(url('png', apng)))
})

test('bounds GIF decoding work by frame count and total displayed pixels', () => {
  const bytes = Buffer.from(gif, 'base64')
  const header = bytes.subarray(0, 38)
  const frame = bytes.subarray(38, 61)
  const repeat = count => url('gif', Buffer.concat([header, ...Array(count).fill(frame), bytes.subarray(-1)]))
  assert.doesNotThrow(() => parseAttachment(repeat(120)))
  assert.throws(() => parseAttachment(repeat(121)))
  header.writeUInt16LE(1280, 6)
  header.writeUInt16LE(1280, 8)
  assert.throws(() => parseAttachment(repeat(25)))
})

test('rejects unsupported or mislabelled files in Korean before decoding', async () => {
  await assert.rejects(prepareAttachment(new Blob(['<svg/>'], { type: 'image/svg+xml' })), /이미지|사진|지원/)
  await assert.rejects(prepareAttachment(new Blob([Buffer.from(gif, 'base64')], { type: 'image/png' })), /이미지|사진/)
  await assert.rejects(prepareAttachment(new Blob([new Uint8Array(1024 ** 2 + 1)], { type: 'image/gif' })), /1\s*MB/)
})
