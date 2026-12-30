// Seconds on the decoded media timeline, never the countdown or wall clock.
export function captionAt(lines, time, rate = 1, reduce = false) {
  let left = 0, right = lines.length
  while (left < right) {
    const mid = (left + right) >> 1
    if (lines[mid][0] <= time) left = mid + 1
    else right = mid
  }
  const index = left - 1
  if (index < 0 || !lines[index][1]) return null
  const [start, text] = lines[index]
  const next = lines[left]?.[0] ?? start + 6
  const end = Math.min(next, start + Math.min(10, Math.max(4.5, text.length * .29)))
  if (time >= end) return null
  const span = end - start
  // Cap fades in real seconds for slow passages and as a fraction of a bar for rap.
  const fadeIn = Math.min(.25 * rate, span * .14)
  const fadeOut = Math.min(.42 * rate, span * .18)
  const raw = Math.max(0, Math.min((time - start) / fadeIn, (end - time) / fadeOut, 1))
  const alpha = reduce ? 1 : raw * raw * (3 - 2 * raw)
  return { index, text, alpha, y: (1 - alpha) * (time - start < fadeIn ? .7 : -.9) }
}

export function lyrics(audio, stage, view) {
  const region = document.createElement('div')
  region.id = 'ny-caption'
  const line = document.createElement('span')
  region.append(line)
  region.hidden = true
  stage.querySelector('.launch').before(region)
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let lines = [], previous, enabled = true, source, request, drawn = -1
  const reset = () => { drawn = -1; previous = undefined; region.hidden = true }
  function draw(force = false) {
    const showing = !audio.muted && !audio.paused && !audio.error && enabled && !!lines.length
    if (stage.hasAttribute('data-captioning') !== showing) stage.toggleAttribute('data-captioning', showing)
    if (!showing) {
      if (!region.hidden) reset()
      return
    }
    const t = audio.currentTime
    if (!force && Math.abs(drawn - t) < 1/45) return
    drawn = t
    const cue = captionAt(lines, t, audio.playbackRate, reduce.matches)
    if (!cue) {
      if (!region.hidden) reset()
      return
    }
    if (previous !== cue.index) {
      region.hidden = false
      line.textContent = cue.text
      line.dataset.size = cue.text.length > 39 ? 's' : cue.text.length > 24 ? 'm' : 'l'
      previous = cue.index
    }
    const opacity = cue.alpha.toFixed(2)
    if (line.style.opacity !== opacity) {
      line.style.opacity = opacity
      line.style.transform = 'translateY(' + cue.y.toFixed(3) + 'em)'
    }
  }
  for (const event of ['play','pause','error','seeked','ended']) {
    audio.addEventListener(event, () => draw(true))
  }
  async function load(track) {
    if (track.id === source) return
    source = track.id
    request?.abort()
    request = new AbortController()
    reset()
    lines = []
    view.update({ lines, captionsFailed: false })
    try {
      const result = await fetch('/api/playlist/' + source + '/captions', {
        mode:'same-origin', credentials:'omit', redirect:'error', signal: request.signal
      })
      if (!result.ok) throw Error()
      const data = await result.json()
      if (source !== track.id) return
      if (!Array.isArray(data) || !data.length || !data.every(([s, text]) => Number.isFinite(s) && typeof text === 'string')) throw Error()
      lines = data
      view.update({ lines })
      draw(true)
    } catch (err) {
      if (source !== track.id || err.name === 'AbortError') return
      source = null
      view.update({ captionsFailed:true })
    }
  }
  return { load, draw, toggle() { enabled = !enabled; view.update({ captionsOff:!enabled }); draw(true) } }
}
