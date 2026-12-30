// One lap spans the same 10,000 milliseconds as clock.js. Using milliseconds
// as SVG path units keeps seeks, preview resets and dropped frames exact.
const lap = 10_000
const svgNS = 'http://www.w3.org/2000/svg'

function svg(name, attrs, ...children) {
  const node = document.createElementNS(svgNS, name)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  node.append(...children)
  return node
}

function tickPath(major) {
  // One long mark per second, with four fifth-second subdivisions.
  const lines = []
  for (let i = 0; i < 50; i++) {
    if ((i % 5 === 0) !== major) continue
    const angle = i * Math.PI / 25
    const point = r => [(100 + r * Math.sin(angle)).toFixed(2), (100 - r * Math.cos(angle)).toFixed(2)]
    lines.push('M' + point(93) + 'L' + point(major ? 98 : 95))
  }
  return lines.join('')
}

export function setupRing() {
  const final = document.querySelector('#final')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const circle = { cx:100, cy:100, r:87 }
  const arc = svg('circle', {
    ...circle, class:'ring-arc', transform:'rotate(-90 100 100)',
    pathLength:lap, 'stroke-dasharray':lap + ' ' + lap, stroke:'url(#ring-spectrum)',
  })
  const bead = svg('g', { class:'ring-bead' },
    svg('circle', { cx:100, cy:13, r:6.8, class:'ring-halo' }),
    svg('circle', { cx:100, cy:13, r:3.65, class:'ring-core' }))
  const fill = svg('g', { class:'ring-fill' }, arc, bead)
  const face = svg('svg', {
    class:'countdown-ring', viewBox:'0 0 200 200', 'aria-hidden':'true', focusable:'false', fill:'none',
  },
  svg('defs', {}, svg('linearGradient', { id:'ring-spectrum', x1:'100%', y1:'0%', x2:'0%', y2:'100%' },
    svg('stop', { offset:'0%', class:'ring-light' }),
    svg('stop', { offset:'56%', class:'ring-mid' }),
    svg('stop', { offset:'100%', class:'ring-deep' }))),
  svg('path', { class:'ring-minor', d:tickPath(false) }),
  svg('path', { class:'ring-major', d:tickPath(true) }),
  svg('circle', { ...circle, class:'ring-track' }), fill)

  final.prepend(face)
  final.classList.add('ring-ready')
  final.setAttribute('role', 'timer')
  final.setAttribute('aria-live', 'off')
  let lastSecond, lastOffset
  return function drawRing(remainingMs) {
    const remaining = Math.min(lap, Math.max(0, remainingMs))
    const second = Math.ceil(remaining / 1000)
    if (second !== lastSecond) {
      final.setAttribute('aria-label', second + '초 남음')
      lastSecond = second
    }
    const offset = (reduced.matches ? second * 1000 : remaining) - lap
    if (offset === lastOffset) return
    // A negative dash offset erases clockwise starting at twelve o'clock.
    arc.setAttribute('stroke-dashoffset', offset)
    bead.setAttribute('transform', 'rotate(' + (-offset * 360 / lap) + ' 100 100)')
    if (lastOffset === -lap || offset === -lap) fill.setAttribute('visibility', offset === -lap ? 'hidden' : 'visible')
    lastOffset = offset
  }
}
