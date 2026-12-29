import gsap from 'gsap'
import { splitTime } from './clock.js'

const units = ['Days', 'Hours', 'Minutes', 'Seconds', 'Milliseconds']

function createCard(unit, index) {
  const column = document.createElement('div')
  column.className = 'column'
  column.setAttribute('aria-hidden', 'true')
  const card = document.createElement('div')
  card.className = 'card'
  const label = document.createElement('span')
  label.className = 'unit'
  label.textContent = unit
  column.append(card, label)

  function face(type) {
    const layer = document.createElement('div')
    layer.className = type
    const text = document.createElement('span')
    layer.append(text)
    card.append(layer)
    return { layer, text }
  }

  const base = face('base')
  const fast = index === 4
  const back = !fast && face('flap bottom back')
  const top = !fast && face('flap top')
  const bottom = !fast && face('flap bottom')
  let current, flip

  function paint(value, animate) {
    if (value === current) return
    const previous = current
    current = value
    base.text.textContent = value
    if (fast) return
    flip?.kill()
    card.classList.remove('moving')
    card.classList.toggle('triple', value.length === 3)
    if (!animate || !previous || value.length !== previous.length) return

    top.text.textContent = back.text.textContent = previous
    bottom.text.textContent = value
    card.classList.add('moving')
    flip = gsap.timeline({ onComplete: () => card.classList.remove('moving') })
      .set(bottom.layer, { rotationX: 90 })
      .fromTo(top.layer, { rotationX: 0, filter: 'brightness(1)' },
        { rotationX: -90, filter: 'brightness(.32)', duration: .105, ease: 'power2.in' })
      .to(bottom.layer, { rotationX: 0, duration: .155, ease: 'power3.out' })
  }
  return { column, paint }
}

// A short, clipped reel sits above each live face only during the entrance.
// The clock itself stays accurate and the milliseconds never stop updating.
function rollIn(card, value, index) {
  const reel = document.createElement('div')
  reel.className = 'reel'
  const modulus = [366, 24, 60, 60][index]
  for (let offset = 1; offset <= 5; offset++) {
    const face = document.createElement('div')
    face.className = 'frame'
    const text = document.createElement('span')
    const number = (Number(value) + offset) % modulus
    text.textContent = String(number).padStart(value.length, '0')
    face.append(text)
    reel.append(face)
  }
  card.append(reel)
  gsap.fromTo(reel, { yPercent: -80 }, {
    yPercent: 20, duration: .48, delay: .13 + .055*index,
    ease: 'power2.out', onComplete: () => reel.remove(),
  })
}

export function createBoard(board) {
  const cards = units.map(createCard)
  board.append(...cards.map(card => card.column))
  let previous
  return (remaining, animate) => {
    const seconds = Math.floor(remaining / 1000)
    if (previous === seconds) {
      cards[4].paint(String(remaining % 1000).padStart(3, '0'))
      return
    }
    const values = splitTime(remaining)
    const flip = animate && previous === seconds + 1
    cards.forEach((card, i) => card.paint(values[i], flip))
    if (previous === undefined && animate && remaining > 11_000) {
      cards.slice(0,4).forEach(({ column }, i) => rollIn(column.firstChild, values[i], i))
    }
    const [d, h, m, s] = values.map(Number)
    board.setAttribute('aria-label', `${d}일 ${h}시간 ${m}분 ${s}초 남음`)
    previous = seconds
  }
}
