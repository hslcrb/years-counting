import { choices, dials } from './look-tuning.js'

const groups = [
  ['카드 모양', ['surface', 'radius', 'outline', 'fold', 'cardOpacity']],
  ['시계 배치', ['layout', 'marks', 'gap', 'boardScale', 'boardY', 'boardAngle']],
  ['숫자', ['digitScale', 'weight', 'glow'], '숫자 굵기는 굵기 조절을 지원하는 글꼴에서 보여요.'],
  ['제목·로고', ['titleScale', 'titleX', 'titleY', 'titleAngle', 'tracking'], '자간은 글자·로고 탭에서 입력한 문구에 적용돼요.'],
  ['배경 사진', ['photoOpacity', 'photoZoom', 'photoX', 'photoY', 'blur', 'saturation'], '테마에서 배경 사진이나 GIF를 넣고 초점을 맞춰 보세요.'],
  ['무늬와 효과', ['pattern', 'fxOpacity', 'fxHue', 'vignette']],
]
const layerDials = {
  x: ['가로 위치', 0, 100, 50, '%'], y: ['세로 위치', 0, 100, 50, '%'],
  size: ['크기', 3, 45, 19, '%'], angle: ['회전', -180, 180, 0, '°'],
  opacity: ['불투명도', 5, 100, 100, '%'],
}

function create(parent, tag, text) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  parent.append(node)
  return node
}

function slider(parent, id, [label, min, max, fallback, unit], update) {
  const row = create(parent, 'div')
  row.className = 'look-dial'
  const caption = create(row, 'label', label)
  const track = create(row, 'input')
  track.type = 'range'
  caption.htmlFor = track.id = id
  const field = create(row, 'span')
  const number = create(field, 'input')
  number.type = 'number'
  number.ariaLabel = label + ' 직접 입력'
  number.inputMode = 'decimal'
  create(field, 'span', unit)
  let latest = fallback
  const step = id === 'tune-weight' ? 1 : .1
  for (const input of [track, number]) {
    input.min = min
    input.max = max
    input.step = step
    input.oninput = () => {
      const value = input.valueAsNumber
      if (Number.isFinite(value) && value >= min && value <= max && value !== latest) update(value)
    }
  }
  number.onblur = () => { number.value = latest }
  number.onkeydown = event => { if (event.key === 'Enter') number.blur() }
  return (value = fallback) => {
    latest = value
    track.value = value
    track.setAttribute('aria-valuetext', value + unit)
    track.style.setProperty('--filled', (value - min) * 100 / (max - min) + '%')
    if (document.activeElement !== number) number.value = value
  }
}

function selector(parent, name, [label, options], update) {
  const holder = create(parent, 'div')
  holder.className = 'tune-options'
  create(holder, 'span', label)
  const list = create(holder, 'div')
  list.setAttribute('role', 'group')
  list.ariaLabel = label
  for (const [key, text] of Object.entries(options)) {
    const button = create(list, 'button', text)
    button.dataset.tune = name
    button.value = key
    button.onclick = () => update(key)
  }
  return (value = Object.keys(options)[0]) => {
    for (const button of list.children) button.setAttribute('aria-pressed', value === button.value)
  }
}

export function createDials(onTune, onLayer) {
  const panel = document.querySelector('#tuning-groups')
  const controls = {}
  for (const [title, keys, hint] of groups) {
    const section = create(panel, 'details')
    section.open = section === panel.firstElementChild
    create(section, 'summary', title)
    for (const key of keys) {
      const update = value => onTune(key, value)
      controls[key] = choices[key] ? selector(section, key, choices[key], update)
        : slider(section, 'tune-' + key, dials[key], update)
    }
    if (hint) create(section, 'p', hint).className = 'hint'
  }
  const layer = document.querySelector('#layer-dials')
  const sliders = Object.entries(layerDials).map(([key, spec]) =>
    [key, slider(layer, 'sticker-' + key, spec, value => onLayer(key, value))])
  return {
    sync(tuning) {
      for (const [key, draw] of Object.entries(controls)) draw(tuning?.[key])
      document.querySelector('#clear-tuning').disabled = !tuning || !Object.keys(tuning).length
    },
    select(sticker) {
      if (sticker) for (const [key, draw] of sliders) draw(sticker[key])
    },
  }
}
