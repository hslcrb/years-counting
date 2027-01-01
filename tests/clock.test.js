import assert from 'node:assert/strict';
import test from 'node:test';
import { getState, splitTime } from '../src/clock.js';

test('splitTime pads all five fields without truncating three-digit days', () => {
  assert.deepEqual(splitTime(0), ['00', '00', '00', '00', '000']);
  assert.deepEqual(splitTime(183_609_123), ['02', '03', '00', '09', '123']);
  assert.deepEqual(splitTime(31_622_399_009), ['365', '23', '59', '59', '009']);
});

const midnight = Date.parse('2027-01-01T00:00:00+09:00');

test('live countdown targets Seoul midnight and includes leap day', () => {
  assert.deepEqual(getState(midnight - 10_001), {
    year: 2027, phase: 'countdown', remaining: 10_001, preview: false,
  });
  assert.deepEqual(getState(Date.parse('2028-01-02T00:00:00+09:00')), {
    year: 2029, phase: 'countdown', remaining: 365 * 86_400_000, preview: false,
  });
});

test('live final starts at exactly 10 seconds and retains the last millisecond', () => {
  for (const remaining of [10_000, 1_001, 1]) {
    assert.deepEqual(getState(midnight - remaining), {
      year: 2027, phase: 'final', remaining, preview: false,
    });
  }
});

test('opening the page during the first 30 seconds shows the new year', () => {
  for (const elapsed of [0, 15_000, 29_999]) {
    assert.deepEqual(getState(midnight + elapsed), {
      year: 2027, phase: 'celebrate', remaining: 0, preview: false,
    });
  }
  assert.deepEqual(getState(midnight + 30_000), {
    year: 2028, phase: 'countdown', remaining: 365 * 86_400_000 - 30_000, preview: false,
  });
});

test('preview shows a ten-second final followed by five seconds of celebration', () => {
  const start = midnight - 60_000;
  for (const [elapsed, phase, remaining] of [
    [0, 'final', 10_000],
    [9_999, 'final', 1],
    [10_000, 'celebrate', 0],
    [14_999, 'celebrate', 0],
  ]) {
    assert.deepEqual(getState(start + elapsed, start), {
      year: 2027, phase, remaining, preview: true,
    });
  }
  assert.deepEqual(getState(start + 15_000, start), {
    year: 2027, phase: 'countdown', remaining: 45_000, preview: false,
  });
});

test('music keeps the greeting until dismissed, except during the real Seoul countdown', () => {
  const start = midnight - 3600_000
  for (const elapsed of [10_000,15_000,60_000,3500_000]) {
    assert.deepEqual(getState(start + elapsed, start, true), {
      year: 2027, phase: 'celebrate', remaining: 0, preview: true,
    })
  }
  assert.equal(getState(start + 15_000, null, true).phase, 'countdown')
  assert.equal(getState(midnight - 10_000, start, true).phase, 'final')
  assert.equal(getState(midnight - 10_000, start, true).preview, false)
  assert.equal(getState(midnight, start, true).preview, false)
})

test('a suspended tab resumes from the clock instead of replaying skipped frames', () => {
  const start = midnight - 60_000;
  assert.equal(getState(start + 3_368, start).remaining, 6_632);
  assert.deepEqual(getState(midnight - 12_000, start), {
    year: 2027, phase: 'countdown', remaining: 12_000, preview: false,
  });
  assert.deepEqual(getState(midnight + 5_000, start), {
    year: 2027, phase: 'celebrate', remaining: 0, preview: false,
  });
});

test('live final and celebration override an active preview', () => {
  const start = midnight - 14_000;
  assert.equal(getState(midnight - 10_001, start).preview, true);
  assert.deepEqual(getState(midnight - 10_000, start), {
    year: 2027, phase: 'final', remaining: 10_000, preview: false,
  });
  assert.deepEqual(getState(midnight - 1, start), {
    year: 2027, phase: 'final', remaining: 1, preview: false,
  });
  assert.deepEqual(getState(midnight, start), {
    year: 2027, phase: 'celebrate', remaining: 0, preview: false,
  });
});
