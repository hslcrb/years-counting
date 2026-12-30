import assert from 'node:assert/strict'
import test from 'node:test'
import { getState } from '../src/clock.js'
import { createServerClock, newYearTargetMs, planSync } from '../src/midnight-sync.js'

const targetMs = Date.parse('2027-01-01T00:00:00+09:00')
const cueSec = 40
const durationSec = 105
const startMs = targetMs - cueSec * 1000
const plan = (deltaMs, currentSec, playing = true, overrides = {}) => planSync({
  nowMs: targetMs + deltaMs, targetMs, cueSec, durationSec, currentSec, playing, ...overrides
})
const near = (value, expected, epsilon = 1e-7) =>
  assert.ok(Math.abs(value - expected) <= epsilon, 'Expected ' + expected + ', got ' + value)

test('freeze the same KST midnight as the countdown, independent of local zone and leap year', () => {
  assert.equal(newYearTargetMs(2027), targetMs)
  assert.equal(newYearTargetMs(2029), Date.UTC(2028, 11, 31, 15))
  assert.equal(newYearTargetMs(2029) - newYearTargetMs(2028), 366 * 86_400_000)
  assert.equal(getState(targetMs - 1).remaining, 1)
  assert.equal(getState(targetMs + 30_000).year, 2028)
  assert.equal(plan(30_000, 70).phase, 'after')
  assert.throws(() => newYearTargetMs(27), RangeError)
  assert.throws(() => newYearTargetMs(2027.5), RangeError)
})

test('a future start waits, rewinds any premature playback, then requests play at the exact start', () => {
  assert.deepEqual(plan(-40_001, 0, false), {
    phase: 'waiting', action: 'wait', startMs, rate: 1, seekSec: null, desiredSec: 0, driftSec: 0
  })
  assert.equal(plan(-41_000, 3).seekSec, 0)
  assert.equal(plan(-41_000, 3).action, 'wait')
  const first = plan(-40_000, 0, false)
  assert.equal(first.action, 'play')
  assert.equal(first.seekSec, null)
  assert.equal(first.rate, 1)
  assert.equal(plan(-40_000, 0).action, 'continue')
  assert.equal(plan(-1, 0, false, {cueSec: 0}).action, 'wait')
  assert.equal(plan(0, 0, false, {cueSec: 0}).action, 'play')
})

test('small offsets vary speed continuously in either direction, without seeks or jitter', () => {
  const late = plan(-30_000, 9.8)
  const slightlyLate = plan(-30_000, 9.93)
  const early = plan(-30_000, 10.1)
  near(late.driftSec, .2)
  assert.ok(1 < slightlyLate.rate && slightlyLate.rate < late.rate && late.rate <= 1.05)
  assert.ok(.96 <= early.rate && early.rate < 1)
  assert.equal(late.seekSec, null)
  assert.equal(early.seekSec, null)
  assert.equal(plan(-30_000, 9.99).rate, 1)
  assert.equal(plan(-30_000, 10.01).rate, 1)
})

test('a moderately late launch converges with small speed corrections and runs normally through midnight', () => {
  let currentSec = 0
  let seeks = 0
  for (let elapsed = 300; elapsed <= 42_000; elapsed += 50) {
    const tick = plan(elapsed - 40_000, currentSec, elapsed !== 300)
    if (elapsed === 300) {
      assert.equal(tick.action, 'play')
      assert.ok(tick.rate > 1)
    }
    if (tick.seekSec !== null) seeks++
    assert.ok(tick.rate >= .96 && tick.rate <= 1.05)
    if (elapsed >= 38_000) assert.equal(tick.rate, 1)
    if (elapsed === 40_000) near(currentSec, cueSec, .03)
    currentSec = (tick.seekSec ?? currentSec) + tick.rate * .05
  }
  assert.equal(seeks, 0)
})

test('large or unrecoverable offsets seek directly, including rewind and final lock', () => {
  const delayed = plan(-20_000, 0, false)
  assert.equal(delayed.action, 'play')
  assert.equal(delayed.seekSec, 20)
  assert.equal(delayed.rate, 1)
  assert.equal(plan(-30_000, 10.5).seekSec, 10)
  assert.equal(plan(-2_300, 37.5).seekSec, 37.7)
  const lock = plan(-2_000, 38.15)
  assert.equal(lock.phase, 'lock')
  assert.equal(lock.seekSec, 38)
  assert.equal(lock.rate, 1)
  assert.equal(plan(-100, 39.88).seekSec, null)
  assert.equal(plan(0, 39.93).seekSec, 40)
})

test('after midnight resume at current position in the timeline, stop at its natural end', () => {
  assert.deepEqual(plan(5_000, 45), {
    phase: 'after', action: 'continue', startMs, rate: 1, seekSec: null, desiredSec: 45, driftSec: 0
  })
  const resumed = plan(42_000, 14, false)
  assert.equal(resumed.action, 'play')
  assert.equal(resumed.seekSec, 82)
  assert.equal(resumed.rate, 1)
  assert.equal(plan(42_000, 81.91).seekSec, null)
  assert.equal(plan(64_999, 104.999).action, 'continue')
  assert.equal(plan(65_000, 103).action, 'stop')
  assert.equal(plan(70_000, 0, false).phase, 'ended')
  assert.equal(plan(70_000, 0, false).seekSec, null)
})

test('unavailable metadata and impossible cue points never suggest playback', () => {
  for (const overrides of [
    {durationSec: NaN}, {durationSec: Infinity}, {durationSec: 0}, {currentSec: -1},
    {cueSec: -1}, {cueSec: durationSec}, {cueSec: durationSec + 1}, {nowMs: NaN}, {targetMs: Infinity}
  ]) {
    const result = plan(0, 0, false, overrides)
    assert.equal(result.phase, 'invalid')
    assert.equal(result.action, 'stop')
    assert.equal(result.seekSec, null)
    assert.equal(result.rate, 1)
  }
})

// The clock has no live network, timers that drive the simulation, or wall-clock reads.
// A sample timestamp represents the midpoint, with optional server error.
const json = nowMs => ({ ok: true, json: async () => ({ nowMs }) })
function fixture(samples, skew = -45_000) {
  let mono = 100
  let wall = targetMs + skew
  const calls = []
  function advance(real, wallStep = real) { mono += real; wall += wallStep }
  const clock = createServerClock({
    performanceNow: () => mono,
    dateNow: () => wall,
    fetchFn: async (path, options) => {
      calls.push([path, options])
      const sample = samples.shift()
      if (typeof sample === 'function') return sample(options.signal)
      const {rtt, noise = 0, wallStep = rtt} = sample
      const timestamp = targetMs + mono - 100 + rtt / 2 + noise
      advance(rtt, wallStep)
      return json(timestamp)
    }
  })
  return {clock, calls, advance}
}

test('no request on construction or now(), one burst picks its shortest RTT midpoint and excludes credentials', async () => {
  const {clock, calls, advance} = fixture([{rtt: 90, noise: 20}, {rtt: 12}, {rtt: 30, noise: -10}])
  assert.equal(clock.now(), targetMs - 45_000)
  assert.equal(calls.length, 0)
  assert.deepEqual(clock.status(), {synced: false, rttMs: null, ageMs: null, offsetMs: null})
  const burst = clock.sync()
  assert.equal(clock.sync(1), burst)
  assert.equal(await burst, true)
  assert.equal(calls.length, 3)
  for (const [path, options] of calls) {
    assert.equal(path, '/api/playlist/time')
    assert.equal(options.method, 'GET')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.mode, 'same-origin')
    assert.equal(options.redirect, 'error')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.referrerPolicy, 'no-referrer')
  }
  assert.equal(clock.now(), targetMs + 132)
  assert.deepEqual(clock.status(), {synced: true, rttMs: 12, ageMs: 30, offsetMs: 45_000})
  advance(150.5, 180)
  near(clock.now(), targetMs + 282.5)
  assert.equal(clock.status().ageMs, 180.5)
})

test('suspend with a stopped monotonic timer preserves the previous correction but requires resampling', async () => {
  const {clock, advance, calls} = fixture([{rtt: 10}, {rtt: 18, noise: 30_000}])
  assert.equal(await clock.sync(1), true)
  advance(100, 30_100)
  assert.equal(clock.now(), targetMs + 30_110)
  assert.equal(clock.status().synced, false)
  assert.equal(calls.length, 1)
  assert.equal(await clock.sync(1), true)
  assert.equal(clock.status().synced, true)
  assert.equal(clock.now(), targetMs + 30_128)
  advance(300_001)
  assert.equal(clock.status().synced, false)
  assert.equal(clock.now(), targetMs + 330_129)
})

test('a backwards wall-clock correction does not rewind the synchronized countdown', async () => {
  const {clock, advance} = fixture([{rtt: 6}])
  await clock.sync(1)
  advance(500, -3_000)
  assert.equal(clock.now(), targetMs + 506)
  assert.equal(clock.status().synced, false)
})

test('bad HTTP, malformed timestamps, slow or suspended responses never replace a good sample', async () => {
  const {clock, calls} = fixture([
    () => ({ok: false}), () => json('invalid'), () => { throw Error('offline') },
    {rtt: 10}, {rtt: 2_100}, {rtt: 4, wallStep: 5_000}
  ])
  assert.equal(await clock.sync(), false)
  assert.equal(clock.now(), targetMs - 45_000)
  assert.equal(await clock.sync(1), true)
  assert.equal(await clock.sync(1), false)
  assert.equal(clock.now(), targetMs + 2_110)
  assert.equal(clock.status().rttMs, 10)
  assert.equal(await clock.sync(1), false)
  assert.equal(clock.status().synced, false)
  assert.equal(calls.length, 6)
})

test('invalidate supersedes an in-flight read even when its response arrives after a new sync', async () => {
  let unblock, originalSignal
  const {clock} = fixture([
    signal => new Promise(resolve => { originalSignal = signal; unblock = resolve }),
    {rtt: 20}
  ])
  const old = clock.sync()
  clock.invalidate()
  assert.equal(originalSignal.aborted, true)
  assert.equal(await clock.sync(1), true)
  unblock(json(targetMs + 900_000))
  assert.equal(await old, false)
  assert.equal(clock.now(), targetMs + 20)
  assert.equal(clock.status().rttMs, 20)
  clock.invalidate()
  assert.equal(clock.status().synced, false)
  assert.equal(clock.now(), targetMs + 20)
})
