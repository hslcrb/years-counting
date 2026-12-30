export const moods = [
  ['새 출발', [64,20,2,65,15,6,13,50,14,36,1,10,26,27,37,59,61,66]],
  ['설렘', [3,55,30,25,38,47,22,28,34,32,48,44,21,67,68,45,11,40,39]],
  ['우리 함께', [16,17,35,23,24,31,54,57,58]],
  ['그리움', [43,7,8,9,4,33,19,49,41,42,46,29,51,52,60]],
  ['기도', [5,12,18,53,56,62,63,69,70,71]],
]

// Intensity from a quiet verse to a full-band chorus. ID 0 is unused.
const energy = [0,
  4,4,3,2,4,4,2,1,2,4,5,5,5,4,2,4,3,2,2,5,
  4,4,5,3,3,3,3,4,2,2,5,2,1,3,3,4,4,4,4,5,
  2,2,3,4,4,2,4,3,4,4,1,3,2,5,3,2,3,5,3,4,
  5,2,3,5,4,2,5,5,4,1,2]
const sameSet = [[23,24,31,54,58],[16,17,35,57],[5,12,18,53,56,62,63,69,70,71]]
export function nextSong(tracks, current, recent, random = Math.random) {
  const options = tracks.filter(t => t.id !== current)
  if (!options.length) return null
  const group = sameSet.find(ids => ids.includes(current)) || moods.find(([,ids]) => ids.includes(current))?.[1]
  const themed = options.filter(t => group?.includes(t.id))
  const pool = themed.length ? themed : options
  const exclude = new Set(recent.slice(-Math.min(8, pool.length)))
  const fresh = pool.filter(t => !exclude.has(t.id))
  const candidates = fresh.length ? fresh : pool
  const weight = t => 1 / (1 + Math.abs(energy[t.id] - energy[current])) ** 2
  let hit = random() * candidates.reduce((sum,t) => sum + weight(t), 0)
  return candidates.find(t => (hit -= weight(t)) <= 0) || candidates.at(-1)
}
