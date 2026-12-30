import test from 'node:test'
import assert from 'node:assert/strict'
import { captionAt } from '../src/lyrics.js'
import { moods, nextSong } from '../src/moods.js'
import { tracks } from '../worker/playlist-catalog.js'

test('sliding lines track speed, upcoming lyric boundaries, seek, rests and reduced motion', () => {
  const lines = [[1,'one'],[1.4,'two'],[5,''],[9,'last']]
  assert.equal(captionAt(lines,0),null)
  assert.ok(captionAt(lines,1.02).y>0)
  assert.ok(captionAt(lines,1.39).y<0)
  assert.equal(captionAt(lines,1.41).text,'two')
  assert.ok(captionAt(lines,1.51,1.05).alpha<captionAt(lines,1.51,.96).alpha)
  assert.equal(captionAt(lines,5),null)
  assert.equal(captionAt(lines,11).text,'last')
  assert.equal(captionAt(lines,15),null)
  assert.equal(captionAt(lines,1.4,1,true).y,0)
  assert.equal(captionAt(lines,1.4,1,true).alpha,1)
  assert.equal(captionAt(lines,1.2).text,'one')
})

test('all 71 choices have unique homes and continue outside recently heard titles',()=>{
  const ids=moods.flatMap(([,list])=>list).sort((a,b)=>a-b)
  assert.deepEqual(ids,tracks.map(t=>t.id))
  for (const id of ids) {
    const next=nextSong(tracks,id,[id],()=>0)
    const group=moods.find(([,list])=>list.includes(id))[1]
    assert.ok(group.includes(next.id))
    const after=nextSong(tracks,next.id,[id,next.id],()=>0)
    assert.ok(![id,next.id].includes(after.id))
  }
  assert.ok([23,24,31,54].includes(nextSong(tracks,58,[58]).id))
  assert.equal(nextSong([tracks[0]],1,[1]),null)
})
