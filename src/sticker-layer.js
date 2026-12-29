import { paintStickerText } from './sticker-text.js'
import './sticker-layer.css'

const clamp = (value, min, max) => Math.max(min, Math.min(max, Math.round(value * 100) / 100))
const rotate = value => clamp(((value + 540) % 360) - 180, -180, 180)
const icons = {
  delete: ['스티커 삭제', 'M6 6l12 12M18 6L6 18'],
  rotate: ['스티커 회전', 'M20 10a8 8 0 1 0-2 8M20 4v6h-6'],
  resize: ['스티커 크기 조절', 'M5 11V5h6M19 13v6h-6M5 5l14 14'],
}

function controls() {
  const frame = document.createElement('div')
  frame.className = 'decal-controls'
  frame.hidden = true
  for (const [name, [label, path]] of Object.entries(icons)) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.tool = name
    button.ariaLabel = button.title = label
    button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + path + '"/></svg>'
    frame.append(button)
  }
  return frame
}

function position(node, item) {
  node.style.left = item.x + '%'
  node.style.top = item.y + '%'
  node.style.width = item.size + 'cqmin'
  node.style.setProperty('--decal-angle', item.angle + 'deg')
}

function createNode(src) {
  const node = document.createElement('div')
  node.className = 'decal'
  node.setAttribute('role', 'button')
  if (src === 'text') return node
  const image = new Image()
  image.alt = ''
  image.draggable = false
  // The format validator has already checked the source. Never treat it as a URL.
  if (/^[a-z]+$/.test(src)) image.src = '/stickers/' + src + '.svg'
  else if (/^data:image\/(gif|png|jpeg|webp);base64,/.test(src)) image.src = src
  node.append(image)
  return node
}

export function createStickerLayer({ onChange, onSelect }) {
  const layer = document.createElement('div')
  layer.id = 'sticker-layer'
  layer.setAttribute('role', 'group')
  layer.ariaLabel = '스티커 편집'
  layer.setAttribute('aria-hidden', 'true')
  const frame = controls()
  layer.append(frame)
  document.body.append(layer)

  let items = []
  let nodes = []
  let selected = -1
  let editing = false
  let drag

  function paint(index, item) {
    position(nodes[index], item)
    if (item.src === 'text') paintStickerText(nodes[index], item)
    nodes[index].firstChild.style.opacity = (item.opacity ?? 100) / 100
    nodes[index].firstChild.style.transform = item.flip ? 'scaleX(-1)' : ''
    if (selected === index) position(frame, item)
  }

  function selection() {
    frame.hidden = !editing || selected < 0
    nodes.forEach((node, i) => {
      node.tabIndex = editing ? 0 : -1
      node.setAttribute('aria-pressed', i === selected)
    })
    if (!frame.hidden) position(frame, items[selected])
  }

  function cancel() {
    if (!drag) return
    const { index, target, id } = drag
    drag = null
    if (target.hasPointerCapture(id)) target.releasePointerCapture(id)
    layer.classList.remove('dragging')
    paint(index, items[index])
  }

  function select(index) {
    const next = editing && Number.isInteger(index) && items[index] ? index : -1
    if (next === selected) return
    cancel()
    selected = next
    selection()
    onSelect(selected)
  }

  function edit(enabled) {
    editing = enabled
    layer.classList.toggle('editing', enabled)
    if (!enabled) {
      select(-1)
      if (layer.contains(document.activeElement)) document.activeElement.blur()
    }
    layer.setAttribute('aria-hidden', String(!enabled))
    selection()
  }

  function render(stickers) {
    cancel()
    // Reuse the same image elements, including across layer-order changes.
    // Reassigning a GIF's src or rebuilding the layer would restart its animation.
    const pool = new Map()
    items.forEach((item, i) => {
      if (!pool.has(item.src)) pool.set(item.src, [])
      pool.get(item.src).push(nodes[i])
    })
    items = stickers
    nodes = items.map(({ src }, index) => {
      const node = pool.get(src)?.shift() ?? createNode(src)
      if (!node.isConnected) layer.insertBefore(node, frame)
      node.dataset.index = index
      node.style.zIndex = index
      node.ariaLabel = '스티커 ' + (index + 1)
      node.setAttribute('aria-description', '방향키로 이동, 더하기와 빼기로 크기 조절, 대괄호로 회전, F로 반전, Delete로 삭제')
      return node
    })
    for (const group of pool.values()) group.forEach(node => node.remove())
    items.forEach((item, index) => paint(index, item))
    if (selected >= items.length) select(-1)
    selection()
  }

  function commit(next, index = selected) {
    const focused = layer.contains(document.activeElement)
    if (onChange(next) === false) return false
    // A parent may render synchronously while saving the change.
    if (items !== next) render(next)
    select(index)
    if (focused && selected >= 0 && !layer.contains(document.activeElement)) {
      nodes[selected].focus({ preventScroll: true })
    }
    return true
  }

  function update(patch) {
    const item = items[selected]
    if (!item || Object.entries(patch).every(([key, value]) => item[key] === value)) return false
    const next = items.slice()
    next[selected] = { ...item, ...patch }
    return commit(next)
  }

  function action(name) {
    const item = items[selected]
    if (!editing || !item) return false
    const next = items.slice()
    switch (name) {
      case 'delete':
        next.splice(selected, 1)
        return commit(next, -1)
      case 'flip': return update({ flip: !item.flip })
      case 'bigger': case 'smaller':
        return update({ size: clamp(item.size + (name === 'bigger' ? 2 : -2), 3, 45) })
      case 'rotate-left': case 'rotate-right':
        return update({ angle: rotate(item.angle + (name === 'rotate-left' ? -15 : 15)) })
      case 'duplicate':
        if (next.length >= 32) return false
        next.push({ ...item, x: item.x + (item.x > 90 ? -5 : 5), y: item.y + (item.y > 90 ? -5 : 5) })
        return commit(next, next.length - 1)
      case 'front': case 'back': {
        const index = name === 'front' ? next.length - 1 : 0
        if (index === selected) return false
        next.splice(selected, 1)
        next.splice(index, 0, item)
        return commit(next, index)
      }
      default: return false
    }
  }

  function offset(event, bounds, item) {
    const x = event.clientX - bounds.left - bounds.width * item.x / 100
    const y = event.clientY - bounds.top - bounds.height * item.y / 100
    return { x, y, radius: Math.hypot(x, y), angle: Math.atan2(y, x) * 180 / Math.PI }
  }

  layer.addEventListener('pointerdown', event => {
    if (!editing || !event.isPrimary || event.button !== 0 || drag) return
    const target = event.target.closest('.decal, [data-tool]')
    if (!target) return
    const tool = target.dataset.tool || 'move'
    if (tool === 'delete') return
    if (tool === 'move') select(Number(target.dataset.index))
    if (selected < 0) return
    event.preventDefault()
    target.focus({ preventScroll: true })
    target.setPointerCapture(event.pointerId)
    const bounds = layer.getBoundingClientRect()
    const original = items[selected]
    drag = {
      id: event.pointerId, target, tool, index: selected, original, bounds,
      start: offset(event, bounds, original), draft: original,
    }
    layer.classList.add('dragging')
  })

  layer.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return
    const { index, original, bounds, start, tool } = drag
    const now = offset(event, bounds, original)
    let patch
    if (tool === 'resize') {
      const delta = (now.radius - start.radius) * Math.SQRT2
      patch = { size: clamp(original.size + delta * 100 / Math.min(bounds.width, bounds.height), 3, 45) }
    } else if (tool === 'rotate') {
      const angle = original.angle + now.angle - start.angle
      patch = { angle: rotate(event.shiftKey ? Math.round(angle / 15) * 15 : angle) }
    } else {
      patch = {
        x: clamp(original.x + (now.x - start.x) * 100 / bounds.width, 0, 100),
        y: clamp(original.y + (now.y - start.y) * 100 / bounds.height, 0, 100),
      }
    }
    drag.draft = { ...original, ...patch }
    paint(index, drag.draft)
  })

  layer.addEventListener('pointerup', event => {
    // Mobile browsers can omit the compatibility click immediately after a drag.
    // A finger lifted off the button must never delete a decal.
    if (event.pointerType === 'touch' && event.isPrimary && event.target.dataset.tool === 'delete' &&
        document.elementFromPoint(event.clientX, event.clientY) === event.target) {
      action('delete')
      return
    }
    if (drag?.id !== event.pointerId) return
    const { index, original, draft } = drag
    drag = null
    layer.classList.remove('dragging')
    if (!update(draft)) paint(index, original)
  })

  for (const type of ['pointercancel', 'lostpointercapture']) {
    layer.addEventListener(type, event => { if (drag?.id === event.pointerId) cancel() })
  }
  layer.addEventListener('click', event => {
    event.stopPropagation()
    const tool = event.target.closest('[data-tool]')?.dataset.tool
    if (tool === 'delete' && event.pointerType !== 'touch') action('delete')
    else if (!event.detail && tool) action(tool === 'rotate' ? 'rotate-right' : 'bigger')
    else if (event.target.closest('.decal')) select(Number(event.target.closest('.decal').dataset.index))
  })
  document.addEventListener('pointerdown', event => {
    if (!editing || drag || event.target.closest('#sticker-layer, #look-editor, #customize, dialog, button, input, textarea, select, a')) return
    select(-1)
  })

  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
  const shortcuts = {
    Delete: 'delete', Backspace: 'delete', f: 'flip', F: 'flip', '[': 'rotate-left',
    ']': 'rotate-right', '+': 'bigger', '=': 'bigger', '-': 'smaller',
  }
  layer.addEventListener('keydown', event => {
    if (!editing || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
    const key = event.key
    if (key === 'Escape' && (drag || selected >= 0)) {
      event.preventDefault()
      event.stopPropagation()
      if (drag) cancel()
      else select(-1)
      return
    }
    if (drag || !event.target.matches('.decal')) return
    if (!(key in arrows || key in shortcuts || key === 'Enter' || key === ' ')) return
    event.preventDefault()
    event.stopPropagation()
    select(Number(event.target.dataset.index))
    if (key in arrows) {
      const [dx, dy] = arrows[key]
      const step = event.shiftKey ? 5 : .5
      const item = items[selected]
      update({ x: clamp(item.x + dx * step, 0, 100), y: clamp(item.y + dy * step, 0, 100) })
    } else if (key in shortcuts) action(shortcuts[key])
  })

  return { render, edit, select, action }
}
