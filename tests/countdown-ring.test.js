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
    dash: (name = 'ring-arc') => nodes.get(name)['stroke-dasharray'].split(' ').map(Number),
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
  assert.equal(attrs('countdown-ring').viewBox, '0 0 100 100')
  for (const name of ['ring-arc', 'ring-track']) {
    assert.equal(attrs(name).r, '45')
    assert.equal(attrs(name)['stroke-linecap'], 'round')
  }
  assert.equal(attrs('ring-arc').transform, 'rotate(-90 50 50) translate(0 100) scale(1 -1)')
  draw(9750)
  assert.equal(final['aria-label'], '10초 남음')
  draw(1)
  assert.equal(final['aria-label'], '1초 남음')
})

const circumference = 90 * Math.PI
function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} should be close to ${expected}`)
}

test('live Seoul midnight and preview share millisecond arc positions across jumps and resets', t => {
  const { attrs, draw, dash } = mount(t)
  const midnight = Date.parse('2027-01-01T00:00:00+09:00')
  const start = midnight - 60_000
  for (const ms of [10_000, 9750, 7500, 5000, 2500, 1, 0, 10_000, 8421]) {
    for (const state of [getState(midnight - ms), getState(start + 10_000 - ms, start)]) {
      draw(state.remaining)
      const [length, gap] = dash()
      near(length, circumference * ms / 10_000)
      near(gap, circumference)
      const angle = attrs('ring-bead').transform.match(/^rotate\(([\d.]+) 50 50\)$/)
      near(Number(angle[1]), (10_000 - ms) * 360 / 10_000)
      assert.equal(attrs('ring-fill').visibility === 'hidden', ms === 0)
    }
  }
})

test('the second arc appears only when there is room for both gaps and resets on replay', t => {
  const { attrs, draw, dash } = mount(t)
  const track = attrs('ring-track')
  assert.equal(track.transform, 'rotate(-83.7 50 50)')
  for (const ms of [10_000, 9650, 9649, 9374, 5000, 2500, 1, 10_000]) {
    draw(ms)
    assert.equal(track.visibility, ms >= 9650 ? 'hidden' : 'visible')
    if (ms < 9650) {
      const [length, gap] = dash('ring-track')
      assert.ok(length > 0)
      near(length + dash()[0], .965 * circumference)
      near(gap, circumference)
    }
  }
})

test('every millisecond shortens the arc, and repeated frames produce no writes', t => {
  const { draw, writes, dash } = mount(t)
  draw(10_500)
  near(dash()[0], circumference)
  for (let ms = 10_000; ms >= 0; ms--) {
    draw(ms)
    near(dash()[0], ms * circumference / 10_000)
    const count = writes()
    draw(ms)
    assert.equal(writes(), count)
  }
  draw(-1)
  near(dash()[0], 0)
})

test('motion preference changes during a frame sequence use whole seconds and resume precisely', t => {
  const { draw, preference, dash, writes } = mount(t)
  draw(4301)
  near(dash()[0], .4301 * circumference)
  preference.matches = true
  draw(4301)
  near(dash()[0], .5 * circumference)
  near(dash('ring-track')[0], .465 * circumference)
  const before = writes()
  draw(4001)
  assert.equal(writes(), before)
  draw(4000)
  near(dash()[0], .4 * circumference)
  preference.matches = false
  draw(3999)
  near(dash()[0], .3999 * circumference)
})
