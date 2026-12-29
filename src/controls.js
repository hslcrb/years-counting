function effect(context, kind) {
  const rate = context.sampleRate
  const buffer = context.createBuffer(1, rate * (kind === 'fireworks' ? 1.6 : .08), rate)
  const samples = buffer.getChannelData(0)

  function burst(time, level, decay, brightness) {
    const start = Math.floor(time * rate)
    const end = Math.min(start + rate * decay * 6, samples.length)
    let noise = 0
    for (let i = start; i < end; i++) {
      noise += (Math.random() * 2 - 1 - noise) * brightness
      samples[i] += noise * level * Math.exp(-(i - start) / (rate * decay))
    }
  }

  if (kind === 'fireworks') {
    burst(0, .95, .24, .035)
    burst(.58, .75, .16, .06)
    for (let i = 0; i < 50; i++) {
      const time = .06 + Math.random() * 1.4
      burst(time, .18 * (1 - time / 1.6), .008, .65)
    }
  } else {
    const level = kind === 'final' ? .36 : .13
    burst(0, level, .004, .65)
    burst(.023, level * .8, .009, .28)
  }
  return buffer
}

function setupSound(notify) {
  const button = document.querySelector('#sound')
  let context, clips

  function play(kind) {
    if (!context || context.state !== 'running') return
    const source = context.createBufferSource()
    source.buffer = clips[kind] ??= effect(context, kind)
    source.connect(context.destination)
    source.start()
  }

  button.addEventListener('click', async () => {
    if (context) {
      context.close()
      context = clips = null
    } else {
      try {
        const Audio = window.AudioContext || window.webkitAudioContext
        context = new Audio()
        clips = {}
        await context.resume()
        play('tick')
      } catch {
        context = null
        notify('효과음을 재생할 수 없어요')
      }
    }
    button.setAttribute('aria-pressed', String(!!context))
    button.title = context ? '효과음 끄기' : '효과음 켜기'
  })

  return {
    tick: final => play(final ? 'final' : 'tick'),
    celebrate: () => play('fireworks'),
  }
}

function setupFullscreen(notify) {
  const button = document.querySelector('#fullscreen')
  const root = document.documentElement
  const enter = root.requestFullscreen || root.webkitRequestFullscreen
  const exit = document.exitFullscreen || document.webkitExitFullscreen
  if (!enter || !exit || !(document.fullscreenEnabled ?? document.webkitFullscreenEnabled)) {
    button.hidden = true
    return
  }
  const active = () => !!(document.fullscreenElement || document.webkitFullscreenElement)
  function sync() {
    button.setAttribute('aria-pressed', String(active()))
    button.title = active() ? '전체 화면 종료' : '전체 화면'
  }
  sync()
  document.addEventListener('fullscreenchange', sync)
  document.addEventListener('webkitfullscreenchange', sync)
  button.addEventListener('click', async () => {
    try {
      if (active()) await exit.call(document)
      else await enter.call(root)
    } catch {
      notify('전체 화면으로 전환할 수 없어요')
    }
  })
}

export function setupControls() {
  const notice = document.querySelector('#notice')
  let timer
  function notify(message, duration = 2400) {
    clearTimeout(timer)
    notice.textContent = message
    timer = setTimeout(() => { notice.textContent = '' }, duration)
  }
  document.querySelector('#share').addEventListener('click', async () => {
    const url = document.body.classList.contains('watching') ? location.href : document.querySelector('link[rel=canonical]').href
    if (navigator.share) {
      try {
        await navigator.share({ title: document.title, url })
        return
      } catch (error) {
        if (error.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(url)
      notify('링크를 복사했어요')
    } catch {
      notify(url, 10000)
    }
  })
  setupFullscreen(notify)
  return setupSound(notify)
}
