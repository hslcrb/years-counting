import { defaultLook } from './look-format.js'
import { applyTuning } from './look-tuning.js'
import './look.css'

const find = selector => document.querySelector(selector)
const originals = defaultLook()

function light(hex) {
  const [r, g, b] = hex.slice(1).match(/../g).map(n => {
    const s = parseInt(n, 16) / 255
    return s < .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4
  })
  return .2126 * r + .7152 * g + .0722 * b > .2
}

// The title must stay inside the original year slot even for long messages,
// variable-width local fonts, and the smaller slot during the final ten seconds.
function fit(node) {
  if (node.hidden || !node.clientWidth) return
  let lo = 1, hi = node.clientHeight
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    node.style.fontSize = mid + 'px'
    if (node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight + 1) lo = mid
    else hi = mid - 1
  }
  node.style.fontSize = lo + 'px'
}

function image(node, src) {
  if (src && node.getAttribute('src') !== src) node.src = src
  if (!src) node.removeAttribute('src')
  node.hidden = !src
}

export function createRenderer() {
  const stage = find('#stage')
  const title = find('#personal-title')
  const year = find('#year')
  const greeting = find('#greeting')
  const brand = find('#brand-name')
  const cardFaces = document.querySelectorAll('.card .base')
  let look, fontFace
  function refit() {
    fit(title)
    if (greeting.classList.contains('personal')) fit(greeting)
    // Retain the tabular card layout even if the imported display font has wide digits.
    for (const face of cardFaces) {
      const card = face.closest('.card')
      if (look?.font === 'default') {
        card.style.removeProperty('--fit-x')
        continue
      }
      const width = face.firstChild.offsetWidth
      card.style.setProperty('--fit-x', Math.min(1, card.clientWidth * .95 / Math.max(width, 1)))
    }
  }
  const observer = new ResizeObserver(refit)
  observer.observe(title)
  observer.observe(greeting)
  observer.observe(find('#board'))
  document.fonts.addEventListener('loadingdone', refit)
  function letter() {
    if (!look) return
    const text = look.title.trim() || (look.font !== 'default' ? document.body.dataset.year : '')
    title.textContent = text
    title.hidden = !!look.logo || !text
    year.hidden = !!look.logo || !title.hidden
    stage.classList.toggle('lettering', year.hidden)
    find('#sticker-layer').dataset.font = look.font
    const head = find('h1')
    if (year.hidden) head.setAttribute('aria-label', look.logo ? '내 로고' : text)
    else head.removeAttribute('aria-label')
  }
  document.addEventListener('countdown-year', letter)

  return function draw(next, face) {
    const last = look
    look = next
    const fontChanged = fontFace !== face
    if (fontChanged) {
      if (fontFace) document.fonts.delete(fontFace)
      if (face) document.fonts.add(face)
      fontFace = face
    }
    if (last?.effects !== look.effects) {
      document.dispatchEvent(new CustomEvent('look-effects', { detail: look.effects }))
    }
    if (last?.tuning !== look.tuning) applyTuning(stage, look.tuning)
    const { colors } = look
    if (last?.colors !== colors) {
      const keys = Object.keys(colors)
      stage.classList.toggle('painted', keys.some(k => colors[k] !== originals.colors[k]))
      for (const key of keys) document.body.style.setProperty('--ink-' + key, colors[key])
      const bright = light(colors.sky)
      stage.style.setProperty('--contrast', bright ? '#180f23' : '#ffffff')
      document.body.style.setProperty('--accent-ink', light(colors.accent) ? '#160f22' : '#ffffff')
      stage.classList.toggle('daylight', bright)
      const [r, g, b] = colors.accent.slice(1).match(/../g).map(n => parseInt(n, 16))
      const hue = Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180 / Math.PI
      stage.style.setProperty('--tint', (hue - 224) + 'deg')
    }
    if (last?.background !== look.background) image(find('#personal-background'), look.background)
    if (last?.logo !== look.logo) image(find('#personal-logo'), look.logo)
    if (last?.brand !== look.brand) brand.textContent = look.brand === '새해 카운트다운' ? '' : look.brand
    if (last?.greeting !== look.greeting || last?.font !== look.font) {
      greeting.textContent = look.greeting
      greeting.classList.toggle('personal', look.greeting !== originals.greeting || look.font !== 'default')
      greeting.style.removeProperty('font-size')
    }
    if (last?.title !== look.title || last?.logo !== look.logo || last?.font !== look.font || fontChanged || !last) {
      stage.dataset.font = look.font
      letter()
      refit()
    } else if (last.greeting !== look.greeting || last.tuning?.tracking !== look.tuning?.tracking ||
        last.tuning?.weight !== look.tuning?.weight) refit()
  }
}
