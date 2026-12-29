// Shared by the editor, file importer and Worker. Numbers are [label, min, max, default, unit].
// Only changed values are needed in files. Keeping v1 defaults absent preserves older documents.
export const dials = {
  radius: ['모서리 둥글기', 0, 50, 10.5, '%'],
  outline: ['테두리 두께', 0, 6, 0, 'px'],
  fold: ['접힌 선 농도', 0, 100, 100, '%'],
  cardOpacity: ['카드 불투명도', 30, 100, 100, '%'],
  gap: ['카드 간격', 30, 155, 100, '%'],
  boardScale: ['시계 크기', 50, 104, 100, '%'],
  boardY: ['시계 상하 이동', -18, 18, 0, '%'],
  boardAngle: ['시계 기울기', -6, 6, 0, '°'],
  digitScale: ['숫자 크기', 55, 105, 100, '%'],
  weight: ['숫자 굵기', 300, 900, 690, ''],
  glow: ['숫자 빛 번짐', 0, 22, 0, 'px'],
  titleScale: ['제목 크기', 35, 120, 100, '%'],
  titleX: ['제목 좌우 이동', -30, 30, 0, '%'],
  titleY: ['제목 상하 이동', -35, 35, 0, '%'],
  titleAngle: ['제목 회전', -18, 18, 0, '°'],
  tracking: ['제목 자간', -10, 18, -4.5, '%'],
  photoOpacity: ['사진 불투명도', 0, 100, 78, '%'],
  photoZoom: ['사진 확대', 100, 200, 100, '%'],
  photoX: ['사진 가로 초점', 0, 100, 50, '%'],
  photoY: ['사진 세로 초점', 0, 100, 50, '%'],
  blur: ['사진 흐림', 0, 22, 0, 'px'],
  saturation: ['사진 채도', 0, 200, 100, '%'],
  fxOpacity: ['하늘 효과 농도', 0, 100, 100, '%'],
  fxHue: ['하늘 효과 색상', -180, 180, 0, '°'],
  vignette: ['가장자리 어둡게', 0, 100, 0, '%'],
}

export const choices = {
  surface: ['카드 질감', { flip: '플립', flat: '단색', wire: '윤곽', clear: '숫자만' }],
  layout: ['카드 배열', { straight: '일자', arch: '아치', zigzag: '지그재그' }],
  marks: ['표시할 기호', { all: '모두', units: '단위만', none: '숨기기' }],
  pattern: ['배경 무늬', { off: '없음', dots: '점', grid: '격자', stripe: '사선' }],
}

export function validateTuning(input) {
  const invalid = () => { throw new Error('세부 조정 항목이나 값의 범위를 확인해 주세요.') }
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid()
  const tuning = {}
  for (const [name, value] of Object.entries(input)) {
    if (Object.hasOwn(dials, name)) {
      const [, min, max] = dials[name]
      if (!Number.isFinite(value) || value < min || value > max) invalid()
    } else if (!Object.hasOwn(choices, name) || typeof value !== 'string' ||
        !Object.hasOwn(choices[name][1], value)) invalid()
    tuning[name] = value
  }
  return tuning
}

// The same constrained set of CSS variables drives the stage and the full gallery preview.
// Attribute names and units come exclusively from this module.
export function applyTuning(root, tuning) {
  root.classList.toggle('tuned', !!tuning && Object.keys(tuning).length > 0)
  for (const [key, [,,, fallback, unit]] of Object.entries(dials)) {
    if (!tuning) root.style.removeProperty('--t-' + key)
    else {
      const value = tuning[key] ?? fallback
      root.style.setProperty('--t-' + key, unit === '%' ? value / 100 : value + (unit === '°' ? 'deg' : unit))
    }
  }
  for (const [key, [, options]] of Object.entries(choices)) {
    if (tuning) root.dataset[key] = tuning[key] ?? Object.keys(options)[0]
    else delete root.dataset[key]
  }
}
