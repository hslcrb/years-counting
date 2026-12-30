import gsap from 'gsap'

const blue = ['#477bff', '#669fff', '#aecfff', '#edf6ff']
const violet = ['#705dff', '#998fff', '#c7c5ff', '#f5efff']
const silver = ['#7198ff', '#a2c5ff', '#d8e5ff', '#ffffff']

function randomStream() {
  let state = 217
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 4294967296
  }
}

function glow(ctx, x, y, radius, color, strength) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius)
  gradient.addColorStop(0, color)
  gradient.addColorStop(.32, color + '52')
  gradient.addColorStop(1, color + '00')
  ctx.globalAlpha = strength
  ctx.fillStyle = gradient
  ctx.fillRect(x-radius, y-radius, radius*2, radius*2)
}

function dot(ctx, x, y, radius, color, strength) {
  ctx.fillStyle = color
  ctx.globalAlpha = strength
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, 2 * Math.PI)
  ctx.fill()
}

// A long exposure. Sample filaments on a sphere, with drag and a small
// gravitational drop. Paint once on resize so thousands of sparks can stay.
function exposure(ctx, random, x, y, size, palette, power) {
  ctx.save()
  ctx.translate(x, y)
  ctx.globalCompositeOperation = 'lighter'
  glow(ctx, 0, 0, size*1.3, palette[0], .17*power)
  for (let i = 0; i < 245; i++) {
    const angle = i * 2.4 + random()*.3
    const distance = size * (.62 + random()*.45) * Math.sqrt(1-random()**2)
    const dx = Math.cos(angle)*distance
    const dy = Math.sin(angle)*distance
    const gravity = size * (.05 + random()*.16)
    const curve = (random()-.5) * size * .09
    const intensity = (.18 + .82*random()**2)*power
    const width = (.003 + .005*random()) * size
    const tint = palette[Math.floor(random()*2)]
    const point = t => [dx*t + curve*t*t, dy*t + gravity*t**3]
    const start = .03 + random()*.6
    const end = 1-random()*.16
    const [sx,sy] = point(start)
    const [ex,ey] = point(end)
    const trail = ctx.createLinearGradient(sx,sy,ex,ey)
    trail.addColorStop(0, tint+'00')
    trail.addColorStop(.58, tint)
    trail.addColorStop(.92, palette[2])
    trail.addColorStop(1, tint+'00')
    ctx.beginPath()
    ctx.moveTo(sx,sy)
    for (let t = start; t < end; t += .04) ctx.lineTo(...point(t))
    ctx.lineTo(ex,ey)
    ctx.strokeStyle = trail
    ctx.globalAlpha = intensity*.78
    ctx.lineWidth = width*.65
    ctx.stroke()
    if (i%4 === 0) {
      ctx.lineWidth = width*3.2
      ctx.globalAlpha = intensity*.12
      ctx.stroke()
    }
    for (let k = 0; k < 9; k++) {
      const t = .15 + random()*.94
      const [px,py] = point(t)
      dot(ctx,px,py,width*(.25+random()*.55), k%2 ? palette[2] : tint,intensity*random())
    }
    if (i%3 === 0) {
      glow(ctx,ex,ey,width*5, tint,intensity*.75)
      dot(ctx,ex,ey,width*.95,palette[3],intensity)
    }
  }
  glow(ctx,0,0,size*.22,palette[0],power*.62)
  glow(ctx,0,0,size*.1,palette[1],power*.85)
  glow(ctx,0,0,size*.045,palette[3],power)
  ctx.restore()
}

function paintNight(ctx, w, h, mode) {
  if (mode === 'off') return
  const rand = randomStream()
  const small = w < 760 && w < h
  const r = Math.min(.18*w,.28*h)
  for (let i = 0; i < w*h/900; i++) {
    const x = rand()*w, y = rand()*h
    const radius = .26+rand()**5*1.04
    const a = .15+rand()*.65
    if (radius>1) glow(ctx,x,y,6,blue[0],a*.6)
    dot(ctx,x,y,radius,silver[i%4],a)
    if (i%89 === 0) {
      ctx.fillStyle = silver[2]
      ctx.fillRect(x-4,y-.45,8,.9)
      ctx.fillRect(x-.45,y-4,.9,8)
    }
  }
  if (mode === 'stars') return
  if (small) {
    exposure(ctx,rand,w*.095,h*.21,r*1.45,blue,.94)
    exposure(ctx,rand,w*.91,h*.25,r*1.22,violet,.9)
    exposure(ctx,rand,w*.83,h*.82,r*.84,silver,.54)
  } else {
    exposure(ctx,rand,w*.134,h*.325,r,blue,1)
    exposure(ctx,rand,w*.833,h*.248,r*.8,violet,.93)
    exposure(ctx,rand,w*.94,h*.38,r*.48,silver,.68)
    exposure(ctx,rand,w*.265,h*.19,r*.37,silver,.48)
  }
}

function particle(radius) {
  const angle = Math.random()*Math.PI*2
  const speed = radius*(.38+Math.random()*.64)
  return { x: Math.cos(angle)*speed, y: Math.sin(angle)*speed,
    weight: .5+Math.random(), life: .65+Math.random()*.35 }
}

export function setupSky(reduce) {
  const stars = document.querySelector('#stars').getContext('2d')
  const effects = document.querySelector('#shells').getContext('2d')
  let width, height, glints
  let active = []
  let nextBurst = 0
  let celebration = false
  let mode = 'fireworks'

  function resize() {
    width = stars.canvas.clientWidth
    height = stars.canvas.clientHeight
    const scale = Math.min(devicePixelRatio, 2, 2800/Math.max(width,height))
    for (const ctx of [stars,effects]) {
      ctx.canvas.width = Math.max(1, Math.round(width*scale))
      ctx.canvas.height = Math.max(1, Math.round(height*scale))
      ctx.scale(scale,scale)
    }
    paintNight(stars,width,height,mode)
    effects.globalCompositeOperation = 'lighter'
  }

  function launch(x, y, scale = 1) {
    if (reduce.matches || mode !== 'fireworks') return
    const radius = Math.min(width*.25,height*.26)*scale
    const shell = {
      x, y, age: 0, palette: [blue,violet,silver][Math.floor(Math.random()*3)],
      sparks: Array.from({length: 96}, () => particle(radius)),
    }
    if (active.length >= 8) active.shift()
    active.push(shell)
    gsap.to(shell,{ age: 1, ease: 'none', duration: 1.9 })
    gsap.ticker.add(paint)
  }

  function paint() {
    effects.clearRect(0,0,width,height)
    active = active.filter(s => s.age<1)
    if (!active.length) {
      gsap.ticker.remove(paint)
      return
    }
    for (const { age, x, y, sparks, palette } of active) {
      const step = t => 1-Math.exp(-3.8*t)
      const d = step(age)
      const prev = step(Math.max(0,age-.033))
      if (age < .28) glow(effects,x,y,60,palette[1],.7*(1-age/.28))
      for (const s of sparks) {
        if (age >= s.life) continue
        const alpha = 1-(age/s.life)**2
        const gravity = height*.13*age*age
        const px = x+s.x*d
        const py = y+s.y*d+gravity
        effects.lineWidth = s.weight*1.2
        effects.strokeStyle = palette[Math.floor(s.weight*2)]
        effects.globalAlpha = alpha*.76
        effects.beginPath()
        effects.moveTo(x+s.x*prev, y+s.y*prev+gravity*(1-age*.1))
        effects.lineTo(px,py)
        effects.stroke()
        dot(effects,px,py,s.weight,palette[3],alpha)
      }
    }
  }

  function auto(time) {
    if (time < nextBurst) return
    nextBurst = time + (celebration ? .34 : 3.2 + Math.random()*2)
    const side = Math.random() < .5 ? .04 : .75
    launch(width*(side+.21*Math.random()),height*(.11+.72*Math.random()),celebration ? 1.25 : .58)
  }

  function motion() {
    if (reduce.matches || mode !== 'fireworks') {
      active = []
      paint()
      gsap.ticker.remove(auto)
      glints?.revert()
      return
    }
    glints = gsap.to('.shine',{scale: .5, rotation: 36, opacity: .6, duration: 1.6,
      stagger: .8, yoyo: true, repeat: -1, ease: 'sine.inOut'})
    nextBurst = gsap.ticker.time + 2.8
    gsap.ticker.add(auto)
  }

  resize()
  new ResizeObserver(() => {
    if (stars.canvas.clientWidth !== width || stars.canvas.clientHeight !== height) resize()
  }).observe(stars.canvas)
  motion()
  document.addEventListener('look-effects', ({ detail }) => {
    if (detail === mode) return
    mode = detail
    resize()
    motion()
  })
  reduce.addEventListener('change',motion)
  document.addEventListener('click', e => {
    if (e.target.closest('#stage') && !document.body.classList.contains('designing') && !e.target.closest('button, a, aside, dialog, #theater, #playlist')) launch(e.pageX,e.pageY)
  })
  return phase => {
    celebration = phase === 'celebrate'
    if (celebration) {
      launch(.25*width,.36*height,1.35)
      launch(.75*width,.56*height,1.35)
      nextBurst = gsap.ticker.time + .3
    }
  }
}
