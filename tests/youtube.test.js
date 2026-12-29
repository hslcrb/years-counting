import test from 'node:test'
import assert from 'node:assert/strict'
import { targetTime, videoIdFrom } from '../src/youtube.js'

test('extracts just the video ID, dropping addresses, tracking and playlists', () => {
  const id = 'AKcsJqkcRP0'
  for (const input of [id, 'youtu.be/'+id+'?si=abc', 'https://youtube.com/live/'+id,
    'www.youtube.com/watch?v='+id+'&list=abc', 'https://m.youtube.com/shorts/'+id,
    'https://www.youtube-nocookie.com/embed/'+id+'/']) assert.equal(videoIdFrom(input), id)
})

test('rejects arbitrary origins, malformed IDs, credentials and playlists', () => {
  for (const input of ['', 'x', 'https://youtube.com.attacker.test/watch?v=AKcsJqkcRP0',
    'https://user@youtu.be/AKcsJqkcRP0', 'https://youtu.be/AKcsJqkcRP0/extra',
    'javascript:alert(1)', 'https://www.youtube.com/watch?list=AKcsJqkcRP0',
    'ftp://youtu.be/AKcsJqkcRP0', 'https://example.com/live/AKcsJqkcRP0']) assert.equal(videoIdFrom(input), null)
})

test('late viewers use server snapshot age and local elapsed time only while playing', () => {
  const video = { position: 10.4, updatedAt: 2000, playing: true }
  assert.equal(targetTime(video, 8000, 500), 16.9)
  assert.equal(targetTime(video, 1800, 100), 10.4)
  assert.equal(targetTime({ ...video, playing: false }, 8000, 500), 10.4)
})
