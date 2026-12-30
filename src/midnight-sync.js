const KST_MS = 9 * 3_600_000
const LOCK_SEC = 2
const DEADBAND_SEC = .02
const LOCK_ERROR_SEC = .065
const MAX_GAIN = .05
const MAX_LOSS = .04
const MAX_RTT_MS = 2_000
const MAX_SAMPLE_AGE_MS = 5 * 60_000
const CLOCK_STEP_MS = 1_000

// Freeze the chosen year when the user arms playback. An ongoing session
// must not roll over to next year's target after the celebration ends.
export function newYearTargetMs(year) {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) {
    throw new RangeError('Expected a four-digit year')
  }
  return Date.UTC(year, 0, 1) - KST_MS
}

// Pure advice for an explicitly armed player. No timers, DOM access or play().
// Positive drift means the player is behind the intended timeline.
export function planSync({ nowMs, targetMs, cueSec, durationSec, currentSec, playing } = {}) {
  if (![nowMs, targetMs, cueSec, durationSec, currentSec].every(Number.isFinite) ||
      cueSec < 0 || cueSec >= durationSec || currentSec < 0 ||
      !Number.isFinite(targetMs - durationSec * 1000)) {
    return { phase: 'invalid', action: 'stop', desiredSec: null, driftSec: null,
      seekSec: null, rate: 1, startMs: null }
  }
  const startMs = targetMs - cueSec * 1000
  const remaining = (targetMs - nowMs) / 1000
  const desiredSec = Math.max(0, Math.min(durationSec, cueSec - remaining))
  const driftSec = desiredSec - currentSec
  const error = Math.abs(driftSec)
  const base = { startMs, desiredSec, driftSec, seekSec: null, rate: 1 }
  if (nowMs < startMs) {
    return { ...base, phase: 'waiting', action: 'wait', seekSec: currentSec > DEADBAND_SEC ? 0 : null }
  }
  if (desiredSec >= durationSec) return { ...base, phase: 'ended', action: 'stop' }

  const action = playing ? 'continue' : 'play'
  if (remaining <= 0) {
    // At the cue the clock is authoritative. Thereafter tolerate ordinary
    // frame jitter but catch up after buffering, suspension or joining late.
    const tolerance = remaining > -LOCK_SEC ? LOCK_ERROR_SEC : .2
    return { ...base, action, phase: 'after', seekSec: error > tolerance ? desiredSec : null }
  }
  if (remaining <= LOCK_SEC) {
    return { ...base, action, phase: 'lock', seekSec: error > LOCK_ERROR_SEC ? desiredSec : null }
  }

  const tracking = { ...base, action, phase: 'tracking' }
  if (error <= DEADBAND_SEC) return tracking
  const available = remaining - LOCK_SEC
  const limit = driftSec > 0 ? MAX_GAIN : MAX_LOSS
  // Rewind a substantial lead. Jump over delays that even the maximum
  // permitted correction cannot absorb before the lock window.
  if (driftSec <= -.45 || driftSec >= 1.5 || error > available * limit + LOCK_ERROR_SEC) {
    return { ...tracking, seekSec: desiredSec }
  }
  const horizon = Math.max(.4, Math.min(6, available / 2))
  const adjustment = Math.min(limit, (error - DEADBAND_SEC) / horizon)
  return { ...tracking, rate: 1 + Math.sign(driftSec) * adjustment }
}

// Time is read from a monotonic anchor. Wall time is a fallback before the
// first sync and a way of detecting platforms that stop the timer in sleep.
// Only an explicit sync() makes a same-origin request.
export function createServerClock({
  fetchFn = globalThis.fetch,
  dateNow = () => Date.now(),
  performanceNow = () => performance.now()
} = {}) {
  let anchor = null
  let pending = null
  const mark = () => ({ mono: performanceNow(), wall: dateNow() })
  function read() {
    const { mono, wall } = mark()
    if (!anchor) return { nowMs: wall, synced: false, ageMs: null, offsetMs: null, rttMs: null }
    const elapsed = mono - anchor.mono
    const wallElapsed = wall - anchor.wall
    const stepped = elapsed < 0 || Math.abs(wallElapsed - elapsed) > CLOCK_STEP_MS
    // A wall-clock jump and sleep may be indistinguishable. Mark the
    // estimate untrusted until a fresh response, retaining measured skew.
    if (stepped) anchor.stale = true
    const ageMs = Math.max(0, elapsed, stepped ? wallElapsed : 0)
    const nowMs = anchor.epoch + ageMs
    return { nowMs, synced: !anchor.stale && ageMs <= MAX_SAMPLE_AGE_MS,
      ageMs, offsetMs: nowMs - wall, rttMs: anchor.rttMs }
  }

  async function sample(signal) {
    const start = mark()
    const response = await fetchFn('/api/playlist/time', {
      method: 'GET', mode: 'same-origin', credentials: 'omit', cache: 'no-store',
      redirect: 'error', referrerPolicy: 'no-referrer', signal
    })
    if (!response.ok) return null
    const data = await response.json()
    const end = mark()
    const rttMs = end.mono - start.mono
    if (!Number.isSafeInteger(data?.nowMs) || data.nowMs < 0 || data.nowMs > 8.64e15 ||
        !Number.isFinite(rttMs) || rttMs < 0 || rttMs > MAX_RTT_MS ||
        Math.abs(end.wall - start.wall - rttMs) > CLOCK_STEP_MS) return null
    // At the midpoint the server read nowMs, hence at the end add half RTT.
    return { ...end, epoch: data.nowMs + rttMs / 2, rttMs, stale: false }
  }

  async function calibrate(run, count) {
    let best = null
    for (let n = 0; n < count && pending === run; n++) {
      const abort = new AbortController()
      run.abort = abort
      const timer = setTimeout(() => abort.abort(), MAX_RTT_MS)
      try {
        const measured = await sample(abort.signal)
        if (pending !== run || abort.signal.aborted || !measured) continue
        if (!best || measured.rttMs < best.rttMs) {
          // Make the first success usable while the other samples arrive.
          best = measured
          anchor = best
        }
      } catch {
        // An outage never erases a still-useful estimate from an earlier run.
      } finally {
        clearTimeout(timer)
      }
    }
    return pending === run && best !== null && read().synced
  }

  function sync(samples = 3) {
    if (pending) return pending.promise
    const count = Number.isInteger(samples) ? Math.max(1, Math.min(samples, 5)) : 3
    const run = {}
    pending = run
    run.promise = calibrate(run, count).finally(() => {
      if (pending === run) pending = null
    })
    return run.promise
  }

  return {
    now() { return read().nowMs },
    status() {
      const { synced, rttMs, offsetMs, ageMs } = read()
      return { synced, rttMs, offsetMs, ageMs }
    },
    sync,
    invalidate() {
      if (anchor) anchor.stale = true
      const previous = pending
      pending = null
      previous?.abort?.abort()
    }
  }
}
