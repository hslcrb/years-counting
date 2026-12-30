import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { tracks } from '../worker/playlist-catalog.js'
import { newYearTargetMs, planSync } from '../src/midnight-sync.js'

test('the public list has 71 stable numeric IDs, usable cues and display metadata only', () => {
  assert.equal(tracks.length, 71)
  for (const [index, track] of tracks.entries()) {
    assert.deepEqual(Object.keys(track).sort(), ['album','aliases','art','artKind','artist','cue','duration','id','title','wave'])
    assert.equal(track.id, index + 1)
    assert.ok(track.title.trim() && track.artist.trim() && track.album.trim())
    assert.ok(['album', 'cover', 'symbol'].includes(track.artKind))
    assert.match(track.art, /^\/art\/\d+\.(jpg|png|svg)$/)
    assert.equal(Number(track.art.split('/').pop().split('.')[0]), track.id)
    assert.ok(readFileSync(new URL('../public' + track.art, import.meta.url)).length > 200)
    for (const name of [track.title, track.artist, ...track.aliases]) {
      assert.equal(typeof name, 'string')
      assert.doesNotMatch(name, /https?:|\.flac|\.m4a|\.mp3|github|[\\/]|[?&]token=/i)
    }
    assert.equal(track.wave.length, 80)
    assert.ok(track.wave.every(v => Number.isInteger(v) && v >= 0 && v <= 100))
    assert.ok(track.cue > 10 && track.cue + 5 < track.duration)
  }
})

test('every cue is reachable from a late join or a premature start and matches the published start table', () => {
  const targetMs = newYearTargetMs(2027)
  const doc = readFileSync(new URL('../docs/PLAYLIST.md', import.meta.url), 'utf8')
  for (const {id, title, cue, duration} of tracks) {
    const plan = (nowMs, currentSec, playing) => planSync({nowMs, currentSec, playing, targetMs, cueSec:cue, durationSec:duration})
    const start = targetMs - Math.round(cue * 1000)
    assert.equal(plan(start - 1, 0, false).action, 'wait')
    assert.equal(plan(start, 0, false).action, 'play')
    assert.equal(plan(targetMs - 5000, 0, false).seekSec, cue - 5)
    assert.equal(plan(targetMs - 5000, cue, true).seekSec, cue - 5)
    assert.equal(plan(targetMs, cue - 1, true).seekSec, cue)
    assert.equal(plan(targetMs, cue, true).rate, 1)
    const kst = new Date(start + 9 * 3600000).toISOString().slice(11, 22)
    const line = doc.split('\n').find(line => line.startsWith('| ' + String(id).padStart(2, '0') + ' | '))
    assert.ok(line?.includes(title) && line.includes(kst), 'Timing table entry ' + id)
  }
})
