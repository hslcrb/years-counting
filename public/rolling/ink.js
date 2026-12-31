// Each stroke is [colour, nib, x0, y0, ...]. Both axes use integer thousandths
// regardless of pixel density. The paper is always twice as wide as it is tall.
const fonts = { ink: '펜글씨', sans: '고딕체', serif: '바탕체', round: '둥근체' }
const pens = ['#1b344f', '#2047b0', '#076346', '#9b2340', '#662fa1']
const nibs = [4, 7, 13]
const maxStrokes = 150, maxPoints = 4000
const fontId = value => Object.hasOwn(fonts, value) ? value : 'ink'

function render(canvas, ink) {
  const painter = canvas.getContext('2d')
  const scale = canvas.width / 1000
  painter.setTransform(scale, 0, 0, scale, 0, 0)
  painter.clearRect(0, 0, 1000, 500)
  painter.lineCap = painter.lineJoin = 'round'
  for (const stroke of ink) {
    const [colour, nib, firstX, firstY] = stroke
    painter.strokeStyle = painter.fillStyle = pens[colour]
    painter.lineWidth = nibs[nib]
    painter.beginPath()
    if (stroke.length === 4) {
      painter.arc(firstX, firstY / 2, nibs[nib] / 2, 0, Math.PI * 2)
      painter.fill()
      continue
    }
    painter.moveTo(firstX, firstY / 2)
    for (let i = 4; i < stroke.length - 2; i += 2) {
      const x = stroke[i], y = stroke[i + 1] / 2
      painter.quadraticCurveTo(x, y, (x + stroke[i + 2]) / 2, (y + stroke[i + 3] / 2) / 2)
    }
    painter.lineTo(stroke.at(-2), stroke.at(-1) / 2)
    painter.stroke()
  }
}

function make(tag, name, text) {
  const node = document.createElement(tag)
  node.className = name
  if (text) node.textContent = text
  return node
}

function art(size, name, label) {
  const canvas = make('canvas', name)
  canvas.width = size
  canvas.height = size / 2
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', label)
  return canvas
}

// The host is the note's text element, not the containing button or signature.
// Old text-only notes retain their exact typography and line breaks.
export function applyInk(host, note, compact = false) {
  host.dataset.noteFont = fontId(note.font)
  host.textContent = note.text || ''
  host.classList.toggle('with-ink', !!note.ink?.length)
  if (!note.ink?.length) return
  if (compact && note.text) {
    host.replaceChildren(make('span', 'ink-caption', note.text))
  }
  const canvas = art(compact ? 600 : 1200, 'ink-image', '손글씨')
  render(canvas, note.ink)
  host.append(canvas)
}

function button(label, name, icon) {
  const node = make('button', name)
  node.type = 'button'
  node.title = label
  node.setAttribute('aria-label', label)
  if (icon) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('aria-hidden', 'true')
    const path = document.createElementNS(svg.namespaceURI, 'path')
    path.setAttribute('d', icon)
    svg.append(path)
    node.append(svg)
  }
  return node
}

function choices(name, label, values, select) {
  const group = make('div', name)
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', label)
  function choose(value) {
    Array.from(group.children).forEach((item, i) => {
      item.setAttribute('aria-pressed', String(i === value))
    })
    select(value)
  }
  values.forEach((title, i) => {
    const item = button(title, 'ink-option')
    item.onclick = () => choose(i)
    group.append(item)
  })
  return { group, choose }
}

export function initInk() {
  const sheet = document.getElementById('preview')
  const text = sheet.querySelector('textarea')
  const fontIds = Object.keys(fonts)
  let colour, nib, ink, undo, redo, active, frame, total
  const type = choices('ink-fonts', '쪽지 글꼴', Object.values(fonts), i => {
    text.dataset.noteFont = fontIds[i]
  })
  Array.from(type.group.children).forEach((item, i) => {
    item.dataset.noteFont = fontIds[i]
    item.textContent = fonts[fontIds[i]]
  })
  sheet.before(type.group)

  const tools = make('div', 'ink-tools')
  const toggle = button('손글씨 추가', 'ink-toggle', 'M3 21l5-1L21 7l-4-4L4 16zM13 7l4 4M12 21h9')
  const label = make('span', '')
  toggle.append(label)
  const back = button('한 획 되돌리기', 'ink-back', 'M9 5l-6 6 6 6M3 11h10q8 0 8 8')
  const forward = button('다시 그리기', 'ink-forward', 'M15 5l6 6-6 6M21 11H11q-8 0-8 8')
  const erase = button('손글씨 모두 지우기', 'ink-erase', 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7')
  tools.append(toggle, back, forward, erase)
  const panel = make('div', 'ink-panel')
  panel.id = 'ink-panel'
  toggle.setAttribute('aria-controls', panel.id)
  const palette = make('div', 'ink-palette')
  const colours = choices('ink-colours', '펜 색', ['남색', '파랑', '초록', '빨강', '보라'], i => { colour = i })
  const widths = choices('ink-widths', '펜 굵기', ['가는 펜', '중간 펜', '굵은 펜'], i => { nib = i })
  Array.from(colours.group.children).forEach((item, i) => item.style.setProperty('--pen', pens[i]))
  Array.from(widths.group.children).forEach((item, i) => item.style.setProperty('--nib', [2, 4, 7][i] + 'px'))
  palette.append(colours.group, widths.group)
  const pad = make('div', 'ink-pad')
  const canvas = art(1200, 'ink-canvas', '손글씨 입력 영역')
  const hint = make('span', 'ink-hint', '손가락이나 펜으로 써 보세요')
  hint.setAttribute('aria-hidden', 'true')
  pad.append(canvas, hint)
  const status = make('div', 'ink-status')
  status.setAttribute('role', 'status')
  panel.append(palette, pad, status)
  text.after(tools, panel)

  function update() {
    const open = !panel.hidden
    const empty = ink.length === 0
    sheet.classList.toggle('inking', open)
    toggle.setAttribute('aria-expanded', String(open))
    const title = open ? '손글씨 접기' : empty ? '손글씨 추가' : '손글씨 편집'
    label.textContent = title
    toggle.title = title
    toggle.setAttribute('aria-label', title)
    hint.hidden = !empty || !open
    back.hidden = forward.hidden = erase.hidden = !open
    back.disabled = !undo.length
    forward.disabled = !redo.length
    erase.disabled = empty
    text.required = empty
    status.textContent = total >= maxPoints || ink.length >= maxStrokes
      ? '이 쪽지에 쓸 수 있는 잉크를 다 썼어요. 한 획 되돌리거나 새 쪽지에 이어 써 주세요.'
      : ''
  }

  function paint() {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = null
      render(canvas, ink)
    })
  }

  function finish() {
    if (active != null && canvas.hasPointerCapture(active)) canvas.releasePointerCapture(active)
    active = null
  }

  function setInk(next) {
    finish()
    ink = next
    total = ink.reduce((sum, line) => sum + line.length / 2 - 1, 0)
    update()
    paint()
  }

  // Store stroke references rather than duplicating every point for each step.
  function remember() {
    undo.push(ink)
    if (undo.length > maxStrokes) undo.shift()
    redo = []
  }
  erase.onclick = () => { remember(); setInk([]) }
  back.onclick = () => { redo.push(ink); setInk(undo.pop()) }
  forward.onclick = () => { undo.push(ink); setInk(redo.pop()) }
  toggle.onclick = () => {
    finish()
    panel.hidden = !panel.hidden
    update()
    if (!panel.hidden) pad.scrollIntoView({ block: 'nearest' })
  }

  function sample(event, rect, end = false) {
    if (total >= maxPoints) return
    const line = ink.at(-1)
    const normalize = fraction => Math.max(0, Math.min(1000, Math.round(1000 * fraction)))
    const x = normalize((event.clientX - rect.left) / rect.width)
    const y = normalize((event.clientY - rect.top) / rect.height)
    if (line.length > 2) {
      const distance = Math.hypot(line.at(-2) - x, (line.at(-1) - y) / 2)
      if (!distance || (!end && distance < 4)) return
    }
    line.push(x, y)
    total++
    paint()
    if (total >= maxPoints) update()
  }

  canvas.oncontextmenu = event => event.preventDefault()
  canvas.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary || active != null) return
    event.preventDefault()
    if (ink.length >= maxStrokes || total >= maxPoints) return
    canvas.setPointerCapture(event.pointerId)
    active = event.pointerId
    remember()
    ink = [...ink, [colour, nib]]
    sample(event, canvas.getBoundingClientRect())
    update()
  }
  canvas.onpointermove = event => {
    if (event.pointerId !== active) return
    const rect = canvas.getBoundingClientRect()
    const samples = event.getCoalescedEvents?.()
    if (samples?.length) samples.forEach(point => sample(point, rect))
    else sample(event, rect)
  }
  canvas.onpointerup = event => {
    if (event.pointerId !== active) return
    sample(event, canvas.getBoundingClientRect(), true)
    finish()
  }
  canvas.onpointercancel = canvas.onlostpointercapture = event => {
    if (event.pointerId === active) finish()
  }

  function restore({ font = 'ink', ink: strokes = [] } = {}) {
    undo = []
    redo = []
    type.choose(fontIds.indexOf(fontId(font)))
    colours.choose(0)
    widths.choose(1)
    panel.hidden = !strokes.length
    setInk(strokes.map(line => line.slice()))
  }
  const reset = () => restore()
  text.form.addEventListener('reset', reset)
  reset()
  return { reset, restore, value: () => ({ font: text.dataset.noteFont, ink: ink.map(line => line.slice()) }) }
}
