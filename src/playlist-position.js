// The collapsed player and the open panel have different footprints. Keep
// independent anchors in stage coordinates, never the result of a resize.
const key = 'countdown.playlist.positions.v2'
const pad = 8
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

function positions() {
  const saved = {}
  try {
    const data = JSON.parse(localStorage.getItem(key))
    for (const id of ['playlist-open', 'playlist-panel']) {
      const point = data?.[id]
      if (Array.isArray(point) && point.length === 2 &&
        point.every(n => Number.isFinite(n) && n >= 0 && n <= 1)) saved[id] = point
    }
  } catch { /* An unavailable or invalid store leaves automatic placement enabled. */ }
  return saved
}

export function positionPlaylist() {
  const stage = document.querySelector('#stage')
  const title = stage.querySelector('h1')
  const header = stage.querySelector('header')
  const layer = stage.querySelector('#playlist')
  const tile = layer.querySelector('#playlist-open')
  const panel = layer.querySelector('#playlist-panel')
  const handle = panel.querySelector('#playlist-drag')
  const ring = stage.querySelector('#final')
  const exit = stage.querySelector('#preview')
  const saved = positions()
  let drag, frame

  function save(node, point) {
    if (point) saved[node.id] = point
    else delete saved[node.id]
    try { localStorage.setItem(key, JSON.stringify(saved)) } catch { /* Keep this tab's choice. */ }
  }

  // The look editor scales the entire stage. Convert client pixels back into
  // CSS pixels inside it, both for measured title bounds and for pointer input.
  function measure() {
    const origin = layer.getBoundingClientRect()
    const width = layer.clientWidth
    const scale = origin.width / width
    const height = Math.min(layer.clientHeight, (window.visualViewport?.height || innerHeight) / scale)
    const box = element => {
      const rect = element.getBoundingClientRect()
      return {
        left: (rect.left - origin.left) / scale, right: (rect.right - origin.left) / scale,
        top: (rect.top - origin.top) / scale, bottom: (rect.bottom - origin.top) / scale,
      }
    }
    return { width, height, scale, box }
  }

  function place(node, area, x, y) {
    const left = clamp(x, pad, area.width - node.offsetWidth - pad)
    const top = clamp(y, pad, area.height - node.offsetHeight - pad)
    node.style.left = Math.round(left) + 'px'
    node.style.top = Math.round(top) + 'px'
    return [left / area.width, top / area.height]
  }

  function refresh() {
    if (drag || !layer.clientWidth || !layer.getBoundingClientRect().width) return
    let area = measure()
    // Measure the tile even while the panel is open. Opening the player must
    // not collapse the space beneath a narrow title and shift the clock.
    const tileWidth = tile.offsetWidth || parseFloat(getComputedStyle(layer).getPropertyValue('--playlist-tile-width'))
    const besideTitle = area.box(title).right + 12 + tileWidth <= area.width - pad
    // A wide custom title may fill the header, but leave room by the dial.
    // Use its largest possible diameter (53svh), independent of row styles,
    // so toggling the row cannot repeatedly change the decision.
    const besideDial = !besideTitle && !ring.hidden &&
      area.width >= Math.min(760, innerHeight * .53) + 2 * tileWidth + 4 * pad
    const row = !besideTitle && !besideDial
    if (stage.hasAttribute('data-music-row') !== row) {
      stage.toggleAttribute('data-music-row', row)
      area = measure()
    }
    const { width, height, box } = area
    layer.style.setProperty('--playlist-height', Math.floor(height - 2 * pad) + 'px')
    const node = panel.hidden ? tile : panel
    const w = node.offsetWidth, h = node.offsetHeight
    const preset = saved[node.id]
    if (preset) {
      const x = clamp(preset[0] * width, pad, width - w - pad)
      const y = clamp(preset[1] * height, pad, height - h - pad)
      // Keep the exit tappable even after the dial changes to the greeting.
      // Avoid overwriting the saved anchor when moving the tile temporarily.
      const overlaps = element => {
        const rect = box(element)
        return x + w > rect.left && x < rect.right && y + h > rect.top && y < rect.bottom
      }
      if (node !== tile || !((!ring.hidden && overlaps(ring)) ||
          (exit.classList.contains('playing') && overlaps(exit)))) {
        place(node, area, x, y)
        return
      }
    }
    if (node === panel) {
      place(node, area, (width - w) / 2, (height - h) / 2)
      return
    }
    if (besideDial) {
      const dial = box(ring)
      place(tile, area, (dial.right + width - w) / 2, (dial.top + dial.bottom - h) / 2)
      return
    }
    const heading = box(title)
    const content = stage.querySelector('#board:not([hidden]), #final:not([hidden]), #greeting:not([hidden])')
    const next = content && box(content)
    let x = row ? (width - w) / 2 : Math.min(width - w - pad, heading.right + clamp(width * .025, 12, 36))
    const bottom = next?.top ?? heading.bottom + h + 12
    let y = row ? (heading.bottom + bottom - h) / 2 : (heading.top + heading.bottom - h) / 2
    // In a very short landscape view the final heading can be shorter than
    // the button. Use the space beside the dial instead of covering controls.
    const top = box(header).bottom + 6
    if (content === ring && top + h + 4 > bottom && next.right + w + 2 * pad <= width) {
      x = Math.max(x, next.right + pad)
    }
    y = Math.max(top, y)
    if (next && x + w > next.left && x < next.right) y = Math.min(y, bottom - h - 4)
    place(tile, area, x, y)
  }

  function attach(node, grip) {
    const control = event => grip !== tile && event.target.closest('button, input, a, select, textarea')
    let suppress = false
    grip.addEventListener('pointerdown', event => {
      if (drag || !event.isPrimary || event.button !== 0 || control(event)) return
      suppress = false
      grip.setPointerCapture(event.pointerId)
      drag = {
        id: event.pointerId, grip, area: measure(), x: event.clientX, y: event.clientY,
        left: node.offsetLeft, top: node.offsetTop,
      }
    })
    function current(event) {
      return drag?.grip === grip && event.pointerId === drag.id
    }
    grip.addEventListener('pointermove', event => {
      if (!current(event)) return
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y
      if (!drag.point && Math.hypot(dx, dy) < 5) return
      grip.setAttribute('data-dragging', '')
      drag.point = place(node, drag.area, drag.left + dx / drag.area.scale, drag.top + dy / drag.area.scale)
    })
    function end(event) {
      if (!current(event)) return
      if (drag.point && event.type === 'pointerup') {
        save(node, drag.point)
        suppress = true
      }
      drag = null
      grip.removeAttribute('data-dragging')
      refresh()
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) grip.addEventListener(type, end)
    grip.addEventListener('click', event => {
      // Only swallow the click synthesized for a drag. Keyboard activation
      // has detail 0, and the next genuine tap starts with a new pointerdown.
      if (!suppress || !event.detail || control(event)) return
      suppress = false
      event.preventDefault()
      event.stopImmediatePropagation()
    }, true)
    grip.addEventListener('keydown', event => {
      if (drag || control(event) || event.altKey || event.ctrlKey || event.metaKey) return
      const delta = { ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1] }[event.key]
      if (!delta && event.key !== 'Home') return
      event.preventDefault()
      if (delta) {
        const step = event.shiftKey ? 32 : 8
        save(node, place(node, measure(), node.offsetLeft + delta[0] * step, node.offsetTop + delta[1] * step))
      } else save(node, null)
      refresh()
    })
    if (grip === handle) grip.addEventListener('dblclick', event => {
      if (!control(event)) { save(panel, null); refresh() }
    })
  }

  attach(tile, tile)
  attach(panel, handle)
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; refresh() })
  }
  const sizes = new ResizeObserver(schedule)
  for (const element of [layer, title, stage.querySelector('main'), tile, panel, ring, exit]) sizes.observe(element)
  const changes = new MutationObserver(schedule)
  changes.observe(document.body, { attributeFilter:['data-phase', 'class'] })
  changes.observe(stage, { attributeFilter:['class', 'style', 'data-font', 'data-layout'] })
  window.addEventListener('resize', schedule)
  window.visualViewport?.addEventListener('resize', schedule)
  document.fonts?.addEventListener('loadingdone', schedule)
  refresh()
  return refresh
}
