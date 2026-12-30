/*!
 * Animated Circular Progress Bar by Dillion Verma (Magic UI), ported to the clock's SVG.
 * https://21st.dev/@dillionverma/components/animated-circular-progress-bar
 * https://magicui.design/r/animated-circular-progress-bar.json
 *
 * MIT License
 *
 * Copyright (c) Magic UI
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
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
    const point = r => [(50 + r * Math.sin(angle)).toFixed(2), (50 - r * Math.cos(angle)).toFixed(2)]
    lines.push('M' + point(47.5) + 'L' + point(major ? 49.6 : 48.45))
  }
  return lines.join('')
}

// Magic UI's two complementary dashes, with the primary arc reflected so the
// empty space advances clockwise. The clock already supplies every frame.
function animatedCircularProgressBar({ min = 0, max = 100, gaugePrimaryColor, gaugeSecondaryColor }) {
  const circumference = 2 * Math.PI * 45
  const percentPx = circumference / 100
  const gapPercent = 1.75
  const percentToDeg = 3.6
  const circle = {
    cx: 50, cy: 50, r: 45, 'stroke-linecap': 'round', 'stroke-dashoffset': 0,
  }
  const secondary = svg('circle', {
    ...circle, class: 'ring-track', stroke: gaugeSecondaryColor,
    transform: `rotate(${-90 + gapPercent * percentToDeg} 50 50)`,
  })
  const primary = svg('circle', {
    ...circle, class: 'ring-arc', stroke: gaugePrimaryColor,
    transform: 'rotate(-90 50 50) translate(0 100) scale(1 -1)',
  })
  const bead = svg('g', { class: 'ring-bead' },
    svg('circle', { cx: 50, cy: 5, r: 3.5, class: 'ring-halo' }),
    svg('circle', { cx: 50, cy: 5, r: 1.8, class: 'ring-core' }))
  const fill = svg('g', { class: 'ring-fill' }, primary, bead)
  const dash = percent => `${percent * percentPx} ${circumference}`
  let lastValue, trackVisible
  function setValue(value) {
    if (value === lastValue) return
    const currentPercent = ((value - min) / (max - min)) * 100
    const elapsed = 100 - currentPercent
    const secondaryPercent = elapsed - 2 * gapPercent
    // A zero-length round dash still paints a dot. Hide it until both gaps fit.
    if (trackVisible !== (secondaryPercent > 0)) {
      trackVisible = secondaryPercent > 0
      secondary.setAttribute('visibility', trackVisible ? 'visible' : 'hidden')
    }
    if (trackVisible) secondary.setAttribute('stroke-dasharray', dash(secondaryPercent))
    primary.setAttribute('stroke-dasharray', dash(currentPercent))
    bead.setAttribute('transform', `rotate(${elapsed * percentToDeg} 50 50)`)
    if (lastValue === min || value === min) fill.setAttribute('visibility', value === min ? 'hidden' : 'visible')
    lastValue = value
  }
  return { secondary, fill, setValue }
}

export function setupRing() {
  const final = document.querySelector('#final')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const gauge = animatedCircularProgressBar({
    max: lap, gaugePrimaryColor: 'url(#ring-spectrum)', gaugeSecondaryColor: 'var(--dial-ink)',
  })
  const face = svg('svg', {
    class: 'countdown-ring', viewBox: '0 0 100 100', 'aria-hidden': 'true', focusable: 'false', fill: 'none',
  },
  svg('defs', {}, svg('linearGradient', { id: 'ring-spectrum', x1: '100%', y1: '100%', x2: '0%', y2: '0%' },
    svg('stop', { offset: '0%', class: 'ring-light' }),
    svg('stop', { offset: '56%', class: 'ring-mid' }),
    svg('stop', { offset: '100%', class: 'ring-deep' }))),
  svg('path', { class: 'ring-minor', d: tickPath(false) }),
  svg('path', { class: 'ring-major', d: tickPath(true) }),
  gauge.secondary, gauge.fill)

  final.prepend(face)
  final.classList.add('ring-ready')
  final.setAttribute('role', 'timer')
  final.setAttribute('aria-live', 'off')
  let lastSecond
  return function drawRing(remainingMs) {
    const remaining = Math.min(lap, Math.max(0, remainingMs))
    const second = Math.ceil(remaining / 1000)
    if (second !== lastSecond) {
      final.setAttribute('aria-label', second + '초 남음')
      lastSecond = second
    }
    gauge.setValue(reduced.matches ? second * 1000 : remaining)
  }
}
