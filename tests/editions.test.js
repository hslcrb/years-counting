import { test } from 'node:test'
import assert from 'node:assert/strict'
import { editions, publicLook } from '../src/editions.js'
import { defaultLook, validateLook } from '../src/look-format.js'

test('complete editions have unique stable links and round-trip through the portable schema', () => {
  assert.equal(new Set(editions.map(e => e.id)).size, editions.length)
  for (const { look } of editions) assert.deepEqual(validateLook(look), look)
  assert.deepEqual(editions.find(e => e.id === 'midnight').look, defaultLook())
})
test('the public copy excludes unused fonts and obscured text without changing the local copy', () => {
  const local = { ...defaultLook(), title: '개인 문구', logo: 'image', customFont: 'personal' }
  const published = publicLook(local)
  assert.equal(published.title, '')
  assert.equal(published.customFont, null)
  assert.equal(local.title, '개인 문구')
  assert.equal(local.customFont, 'personal')
})
