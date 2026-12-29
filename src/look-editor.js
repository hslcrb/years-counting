import { setupWorkshop } from './workshop.js'
import gsap from 'gsap'
import markup from './look-editor.html?raw'
import { defaultLook, MAX_FILE_BYTES, parseLook, readAsset, validateLook } from './look-format.js'
import { decodeLook, downloadLook, localLook } from './look-store.js'
import { packFor, stickers, themes } from './look-themes.js'
import { createStickerLayer } from './sticker-layer.js'
import { createDials } from './look-dials.js'
import { createRenderer } from './look-render.js'
import './look-editor.css'

const find = selector => document.querySelector(selector)
const all = selector => [...document.querySelectorAll(selector)]
const source = key => key.startsWith('data:') ? key : '/stickers/' + key + '.svg'
const empty = () => ({ value: defaultLook(), face: null })

function choice(container, text, key, value) {
  const button = document.createElement('button')
  button.dataset[key] = value
  button.textContent = text
  container.append(button)
  return button
}

function artwork(target, src) {
  const img = new Image()
  img.src = source(src)
  img.alt = ''
  img.draggable = false
  target.prepend(img)
}

function populate() {
  document.body.insertAdjacentHTML('beforeend', markup)
  for (const [index, theme] of themes.entries()) {
    const button = choice(find('.preset-list'), theme.name, 'preset', index)
    const sample = document.createElement('span')
    sample.ariaHidden = 'true'
    for (const [key, value] of Object.entries(theme.colors)) sample.style.setProperty('--swatch-' + key, value)
    const example = document.createElement('b')
    example.textContent = document.body.dataset.year
    sample.append(example)
    artwork(sample, theme.pack[0] || 'spark')
    button.prepend(sample)
  }
  for (const [key, name] of Object.entries(stickers)) {
    const button = choice(find('#sticker-sheet'), '', 'sticker', key)
    artwork(button, key)
    button.ariaLabel = button.title = name + ' 붙이기'
  }
}

function framePreview(panel, stage) {
  const layer = find('#sticker-layer')
  function fit() {
    if (panel.hidden || panel.classList.contains('enlarged')) {
      stage.style.removeProperty('transform')
      layer.style.cssText = ''
      return
    }
    const bounds = panel.getBoundingClientRect()
    const bottom = bounds.top > 1
    const spaceWidth = bottom ? innerWidth : bounds.left
    const spaceHeight = bottom ? bounds.top : innerHeight
    const inset = bottom ? 8 : Math.min(spaceWidth * .038, 34)
    const scale = Math.min((spaceWidth - 2 * inset) / stage.clientWidth,
      (spaceHeight - 2 * inset) / stage.clientHeight)
    const x = (spaceWidth - scale * stage.clientWidth) / 2
    const y = (spaceHeight - scale * stage.clientHeight) / 2
    stage.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')'
    const area = stage.getBoundingClientRect()
    layer.style.inset = area.top + 'px auto auto ' + area.left + 'px'
    layer.style.width = area.width + 'px'
    layer.style.height = area.height + 'px'
  }
  const observer = new ResizeObserver(() => {
    document.body.style.setProperty('--stage-height', stage.offsetHeight + 'px')
    fit()
  })
  observer.observe(panel)
  observer.observe(stage)
  window.addEventListener('resize', fit)
  return fit
}

function sizeCheck(value) {
  // Uploaded data is ASCII. Avoid decoding or copying it on every keystroke.
  const assets = [value.logo, value.customFont, value.background, ...value.stickers.map(item => item.src)]
  const bytes = assets.reduce((n, src) => n + (src?.length || 0), 0)
  if (bytes > MAX_FILE_BYTES - 65536) validateLook(value)
}

export function setupLooks() {
  populate()
  const panel = find('#look-editor')
  const stage = find('#stage')
  const launcher = find('#customize')
  const status = find('#look-status')
  const feedback = find('#look-feedback')
  const draw = createRenderer()
  const past = [], future = []
  let current = empty(), active = -1, busy = false, feedbackTimer, group, lastAction, saveNumber = 0

  function say(message, error = false) {
    clearTimeout(feedbackTimer)
    feedback.textContent = message
    feedback.classList.toggle('warning', error)
    if (message) feedbackTimer = setTimeout(() => { feedback.textContent = '' }, error ? 8000 : 3500)
  }

  const layer = createStickerLayer({
    onChange: items => change({ stickers: items }),
    onSelect(index) {
      active = index
      if (active !== -1 && find('[data-pane=stickers]').hidden) tab('stickers')
      selection()
    },
  })
  function patchSticker(key, value) {
    const items = [...current.value.stickers]
    if (!items[active]) return
    items[active] = { ...items[active], [key]: value }
    change({ stickers: items }, 'adjust:sticker:' + active + ':' + key)
  }
  const dials = createDials((key, value) => {
    change({ tuning: { ...current.value.tuning, [key]: value } }, 'adjust:' + key)
  }, patchSticker)
  const lettering = find('#sticker-text')
  const stickerColor = find('#sticker-color')
  lettering.oninput = () => {
    if ([...lettering.value].length > 24 || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(lettering.value)) {
      lettering.value = current.value.stickers[active].text
      return say('스티커 문구는 한 줄에 24자까지 입력해 주세요.', true)
    }
    patchSticker('text', lettering.value)
  }
  stickerColor.oninput = () => patchSticker('color', stickerColor.value)
  const fit = framePreview(panel, stage)
  function tab(name) {
    for (const btn of all('[data-tab]')) btn.setAttribute('aria-pressed', btn.dataset.tab === name)
    for (const pane of all('[data-pane]')) pane.hidden = pane.dataset.pane !== name
    find('#look-panes').scrollTop = 0
  }
  function selection() {
    const item = current.value.stickers[active]
    dials.select(item)
    find('#edit-lettering').hidden = item?.src !== 'text'
    if (item?.src === 'text') {
      if (lettering.value !== item.text) lettering.value = item.text
      stickerColor.value = item.color
    }
    find('#decal-tools').hidden = active === -1
    find('#move-help').textContent = active === -1 ? '스티커를 붙인 뒤 화면에서 바로 옮겨 보세요.' : '끌어서 이동하고 모서리로 돌리거나 크기를 바꿔요.'
    for (const button of all('[data-layer]')) button.setAttribute('aria-pressed', Number(button.dataset.layer) === active)
  }

  function sync(old) {
    const { value, face } = current
    draw(value, face)
    if (!old || old.tuning !== value.tuning) dials.sync(value.tuning)
    if (old?.stickers !== value.stickers) {
      layer.render(value.stickers)
      find('#decal-count').textContent = value.stickers.length + ' / 32'
      find('#clear-stickers').disabled = !value.stickers.length
      const list = find('#layer-list')
      if (!old || old.stickers.length !== value.stickers.length ||
          value.stickers.some((s, i) => s.src !== old.stickers[i].src)) {
        list.replaceChildren()
        value.stickers.forEach((item, i) => {
          const btn = choice(list, '', 'layer', i)
          const text = item.src === 'text'
          btn.ariaLabel = (i + 1) + '번 ' + (text ? '글자 스티커' : (stickers[item.src] || '내 이미지')) + ' 선택'
          if (text) btn.textContent = 'Aa'
          else artwork(btn, item.src)
        })
      }
      selection()
    }
    for (const input of all('[data-field]')) {
      if (input.value !== value[input.dataset.field]) input.value = value[input.dataset.field]
    }
    for (const input of all('[data-color]')) input.value = value.colors[input.dataset.color]
    for (const btn of all('[data-fx]')) btn.setAttribute('aria-pressed', btn.dataset.fx === value.effects)
    for (const btn of all('#fonts [data-font]')) btn.setAttribute('aria-pressed', btn.dataset.font === value.font)
    for (const btn of all('[data-preset]')) {
      const theme = themes[btn.dataset.preset]
      btn.setAttribute('aria-pressed', Object.keys(theme.colors).every(k => theme.colors[k] === value.colors[k]))
    }
    for (const btn of all('[data-clear]')) btn.hidden = !value[btn.dataset.clear]
    find('#fonts [data-font=custom]').hidden = !value.customFont
    find('#logo-tip').hidden = !value.logo
    find('#look-undo').disabled = !past.length
    find('#look-redo').disabled = !future.length
  }

  async function save() {
    const ticket = ++saveNumber
    status.textContent = '저장 중'
    try {
      await localLook(current.value)
      if (saveNumber === ticket) status.textContent = '이 기기에 저장됨'
    } catch {
      if (saveNumber !== ticket) return
      status.textContent = '저장 공간 확인'
      say('브라우저에 저장할 수 없어요. 파일 탭에서 내려받아 보관하세요.', true)
    }
  }

  // Never enqueue an IndexedDB copy of a multi-megabyte photo on every drag frame.
  let saveTimer
  function flush() {
    if (!saveTimer) return
    clearTimeout(saveTimer)
    saveTimer = null
    save()
  }
  panel.addEventListener('change', flush)
  window.addEventListener('pagehide', flush)
  function apply(next, dragging = false) {
    const old = current.value
    current = next
    sync(old)
    clearTimeout(saveTimer)
    saveTimer = null
    if (dragging) {
      saveNumber++
      status.textContent = '저장 중'
      saveTimer = setTimeout(flush, 180)
    } else save()
  }
  function change(patch, key, face = current.face) {
    if (busy) return false
    // Full documents replace optional fields too, including when importing v1 files.
    const value = patch.format ? patch : { ...current.value, ...patch }
    if (value.tuning === null) delete value.tuning
    try { sizeCheck(value) } catch (error) {
      say(error.message, true)
      return false
    }
    const now = performance.now()
    if (!key || key !== group || now - lastAction > 900) {
      past.push(current)
      if (past.length > 20) past.shift()
      // Large old photos and decoded fonts should not accumulate indefinitely.
      if (face !== current.face || patch.background || patch.customFont || patch.logo ||
          patch.stickers?.some(s => s.src.startsWith('data:'))) {
        const assets = new Set()
        let bytes = 0
        for (let i = past.length - 1; i >= 0; i--) {
          const look = past[i].value
          for (const src of [look.customFont, look.logo, look.background, ...look.stickers.map(s => s.src)]) {
            if (!src || assets.has(src)) continue
            bytes += src.length
            assets.add(src)
          }
          if (bytes > MAX_FILE_BYTES * 2) {
            past.splice(0, i + 1)
            break
          }
        }
      }
    }
    group = key
    lastAction = now
    future.length = 0
    apply({ value, face }, key?.startsWith('adjust:'))
    return true
  }

  function travel(from, to) {
    if (!from.length || busy) return
    group = null
    layer.select(-1)
    to.push(current)
    apply(from.pop())
  }

  function preset(index, random = false) {
    const { colors, effects, pack } = themes[index]
    const own = current.value.stickers.filter(s => s.src === 'text' || s.src.startsWith('data:'))
    const sources = random ? Array.from({ length: 5 }, () => Object.keys(stickers)[Math.floor(Math.random() * 12)]) : pack
    layer.select(-1)
    change({ colors, effects, stickers: [...packFor(sources).slice(0, 32 - own.length), ...own] })
  }

  function add(sources) {
    if (current.value.stickers.length + sources.length > 32) return say('스티커는 32개까지 붙일 수 있어요.', true)
    const items = [...current.value.stickers]
    for (const src of sources) {
      const offset = items.length % 6
      const text = src === 'text'
      const item = { src, x: 35 + offset * 6, y: 32 + (offset % 3) * 13, size: text ? 28 : 19, angle: 0, flip: false }
      if (text) Object.assign(item, { text: '새해!', color: current.value.colors.text })
      items.push(item)
    }
    if (change({ stickers: items })) {
      layer.select(items.length - 1)
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const added = all('#sticker-layer .decal').filter(node => Number(node.dataset.index) >= items.length - sources.length)
        gsap.from(added, { opacity: .2, duration: .24, stagger: .025, clearProps: 'opacity' })
      }
      find('#layer-list').scrollLeft = find('#layer-list').scrollWidth
    }
  }

  function lock(value) {
    busy = value
    find('#look-panes').inert = value
    panel.setAttribute('aria-busy', String(value))
    find('#look-done').disabled = value
  }

  async function load(files, kind) {
    if (busy || !files.length) return
    lock(true)
    say('파일 확인 중…')
    try {
      const first = files[0]
      if (kind === 'import-look') {
        if (first.size > MAX_FILE_BYTES) throw new Error('설정 파일은 32MiB까지 불러올 수 있어요.')
        const value = parseLook(await first.text())
        const face = await decodeLook(value)
        lock(false)
        layer.select(-1)
        if (change(value, null, face)) say('화면을 불러왔어요. 실행 취소로 되돌릴 수 있어요.')
      } else if (kind === 'load-font') {
        const customFont = await readAsset(first, 'font')
        const face = await decodeLook({ ...defaultLook(), customFont })
        lock(false)
        if (change({ font: 'custom', customFont }, null, face)) say('내 글꼴을 적용했어요')
      } else {
        const many = kind === 'add-sticker'
        if (many && current.value.stickers.length + files.length > 32) throw new Error('스티커는 32개까지 붙일 수 있어요.')
        const sources = []
        let size = 0
        for (const file of many ? files : [first]) {
          const src = await readAsset(file, 'image')
          size += src.length
          if (size > MAX_FILE_BYTES) throw new Error('파일 용량을 줄여 주세요. 전체 설정은 최대 32MiB예요.')
          await decodeLook({ ...defaultLook(), logo: src })
          sources.push(src)
        }
        lock(false)
        say('')
        if (many) add(sources)
        else change({ [kind === 'load-logo' ? 'logo' : 'background']: sources[0] })
      }
    } catch (error) {
      say(error.message, true)
    } finally { lock(false) }
  }

  function edit(open) {
    if (busy) return
    if (open) window.scrollTo(0, 0)
    else flush()
    // Leave the public socket and any unfinished chat draft intact while editing.
    document.body.classList.toggle('chatting', !open && !find('#chat').hidden)
    enlarge(false)
    panel.hidden = !open
    stage.inert = open
    document.body.classList.toggle('designing', open)
    launcher.setAttribute('aria-expanded', open)
    layer.edit(open)
    fit()
    if (open) find('[data-tab][aria-pressed=true]').focus({ preventScroll: true })
    else launcher.focus({ preventScroll: true })
  }

  function enlarge(enabled) {
    const button = find('#look-focus')
    panel.classList.toggle('enlarged', enabled)
    button.setAttribute('aria-pressed', enabled)
    button.ariaLabel = button.title = enabled ? '도구 열기' : '크게 편집'
    fit()
  }
  launcher.onclick = () => edit(true)
  find('#look-focus').onclick = () => enlarge(!panel.classList.contains('enlarged'))
  find('#look-done').onclick = () => edit(false)
  panel.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button || busy) return
    const data = button.dataset
    if (data.tab) tab(data.tab)
    else if (data.browse) document.getElementById(data.browse).click()
    else if (data.preset) preset(Number(data.preset))
    else if (data.fx) change({ effects: data.fx })
    else if (data.font) change({ font: data.font })
    else if (data.clear === 'customFont') change({ customFont: null, font: 'default' }, null, null)
    else if (data.clear) change({ [data.clear]: null })
    else if (button.id === 'clear-tuning') change({ tuning: null })
    else if (button.id === 'add-lettering') {
      add(['text'])
      if (!find('#edit-lettering').hidden) {
        lettering.focus()
        lettering.select()
      }
    }
    else if (data.sticker) add([data.sticker])
    else if (data.action) layer.action(data.action)
    else if (data.layer) layer.select(Number(data.layer))
    else if (button.id === 'clear-stickers') change({ stickers: [] })
    else if (button.id === 'shuffle-look') preset(1 + Math.floor(Math.random() * (themes.length - 1)), true)
    else if (button.id === 'look-undo') travel(past, future)
    else if (button.id === 'look-redo') travel(future, past)
    else if (button.id === 'look-reset') {
      layer.select(-1)
      change(defaultLook(), null, null)
      say('처음 모습으로 돌아왔어요. 실행 취소로 복구할 수 있어요.')
    } else if (button.id === 'export-look') {
      try { downloadLook(current.value); say('설정 파일을 만들었어요') }
      catch (error) { say(error.message, true) }
    }
  })

  for (const input of all('[data-field]')) {
    input.oninput = () => {
      const key = input.dataset.field
      if (/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(input.value)) {
        input.value = current.value[key]
        return say('지원하지 않는 제어 문자가 있어요.', true)
      }
      change({ [key]: input.value }, key)
    }
  }
  for (const input of all('[data-color]')) input.oninput = () => {
    const key = input.dataset.color
    change({ colors: { ...current.value.colors, [key]: input.value } }, key)
  }
  for (const input of all('#look-editor input[type=file]')) input.onchange = () => {
    load([...input.files], input.id)
    input.value = ''
  }
  document.addEventListener('keydown', event => {
    if (panel.hidden || busy || event.isComposing || find('dialog[open]')) return
    if (event.key === 'Escape') {
      if (panel.classList.contains('enlarged')) enlarge(false)
      else edit(false)
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && !event.target.closest('input')) {
      event.preventDefault()
      if (event.shiftKey) travel(future, past)
      else travel(past, future)
    }
  })
  document.addEventListener('paste', event => {
    if (panel.hidden || find('dialog[open]') || !event.clipboardData.files.length) return
    event.preventDefault()
    load([...event.clipboardData.files], 'add-sticker')
  })
  document.addEventListener('dragover', event => { if (!panel.hidden) event.preventDefault() })
  document.addEventListener('drop', event => {
    if (panel.hidden || find('dialog[open]')) return
    event.preventDefault()
    const files = [...event.dataTransfer.files]
    if (files.length) load(files, files[0].name.endsWith('.json') ? 'import-look' : 'add-sticker')
  })

  tab('theme')
  sync()
  launcher.disabled = true
  const ready = localLook().then(async saved => {
    if (!saved) return
    const value = validateLook(saved)
    current = { value, face: await decodeLook(value) }
    sync()
    status.textContent = '이 기기에 저장됨'
  }).catch(() => {
    status.textContent = '저장본 확인 필요'
    feedback.textContent = '저장된 화면을 읽지 못했어요. 파일에서 설정을 불러올 수 있어요.'
  }).finally(() => { launcher.disabled = false })

  setupWorkshop({
    ready, read: () => current.value,
    apply(value, face) {
      layer.select(-1)
      if (!change(value, null, face)) throw new Error('편집을 마친 다음 다시 시도해 주세요.')
      if (panel.hidden) window.scrollTo(0, 0)
      else say('작품을 적용했어요. 실행 취소로 되돌릴 수 있어요.')
    },
  })
}
