import assert from 'node:assert/strict'
import test from 'node:test'
import { getState } from '../src/clock.js'
import { setupRing } from '../src/countdown-ring.js'

// Keep the production renderer intact. Only the DOM writes and OS preference
// are substituted, so the tests need neither a browser nor a wall-clock timer.
function mount(t) {
  const nodes = new Map()
  const preference = { matches: false }
  let writes = 0
  const element = () => ({
    attrs: {},
    setAttribute(key, value) {
      this.attrs[key] = String(value)
      if (key === 'class') nodes.set(value, this.attrs)
      writes++
    },
    append() {},
  })
  const final = { ...element(), prepend() {}, classList: { add() {} } }
  globalThis.document = {
    querySelector(selector) { assert.equal(selector, '#final'); return final },
    createElementNS(namespace) {
      assert.equal(namespace, 'http://www.w3.org/2000/svg')
      return element()
    },
  }
  globalThis.matchMedia = query => {
    assert.equal(query, '(prefers-reduced-motion: reduce)')
    return preference
  }
  t.after(() => { delete globalThis.document; delete globalThis.matchMedia })
  const draw = setupRing()
  return {
    draw, preference, final: final.attrs, attrs: key => nodes.get(key),
    offset: () => Number(nodes.get('ring-arc')['stroke-dashoffset']),
    writes: () => writes,
  }
}

test('last ten seconds have a single accessible timer, ten major and forty minor marks', t => {
  const { final, attrs, draw } = mount(t)
  assert.equal(final.role, 'timer')
  assert.equal(final['aria-live'], 'off')
  assert.equal(attrs('countdown-ring')['aria-hidden'], 'true')
  assert.equal(attrs('ring-major').d.match(/M/g).length, 10)
  assert.equal(attrs('ring-minor').d.match(/M/g).length, 40)
  assert.equal(attrs('ring-arc').pathLength, '10000')
  assert.equal(attrs('ring-arc')['stroke-dasharray'], '10000 10000')
  assert.equal(attrs('ring-arc').transform, 'rotate(-90 100 100)')
  draw(9750)
  assert.equal(final['aria-label'], '10초 남음')
  draw(1)
  assert.equal(final['aria-label'], '1초 남음')
})

test('live Seoul midnight and preview share millisecond arc positions across jumps and resets', t => {
  const { attrs, draw, offset } = mount(t)
  const midnight = Date.parse('2027-01-01T00:00:00+09:00')
  const start = midnight - 60_000
  for (const ms of [10_000, 9750, 7500, 5000, 2500, 1, 0, 10_000, 8421]) {
    for (const state of [getState(midnight - ms), getState(start + 10_000 - ms, start)]) {
      draw(state.remaining)
      assert.equal(offset(), ms - 10_000)
      assert.equal(attrs('ring-bead').transform, 'rotate(' + ((10_000 - ms) * 360 / 10_000) + ' 100 100)')
      assert.equal(attrs('ring-fill').visibility === 'hidden', ms === 0)
    }
  }
})

test('every millisecond shortens the arc, and repeated frames produce no writes', t => {
  const { draw, writes, offset } = mount(t)
  draw(10_500)
  assert.equal(offset(), 0)
  for (let ms = 10_000; ms >= 0; ms--) {
    draw(ms)
    assert.equal(offset(), ms - 10_000)
    const count = writes()
    draw(ms)
    assert.equal(writes(), count)
  }
  draw(-1)
  assert.equal(offset(), -10_000)
})

test('motion preference changes during a frame sequence use whole seconds and resume precisely', t => {
  const { draw, preference, offset, writes } = mount(t)
  draw(4301)
  assert.equal(offset(), -5699)
  preference.matches = true
  draw(4301)
  assert.equal(offset(), -5000)
  const before = writes()
  draw(4001)
  assert.equal(writes(), before)
  draw(4000)
  assert.equal(offset(), -6000)
  preference.matches = false
  draw(3999)
  assert.equal(offset(), -6001)
})
