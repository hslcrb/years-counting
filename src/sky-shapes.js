// CSS-pixel stage coordinates. Keep a clear centre for numerals and the timer.
export function shellLayout(w, h) {
  const r = Math.min(.185*w, .28*h)
  return w < 760 && w < h
    ? [[.095*w, .21*h, r*1.45, .96], [.91*w, .25*h, r*1.22, .84], [.83*w, .82*h, r*.84, .52]]
    : [[.134*w, .325*h, r, 1], [.833*w, .248*h, r*.8, .88],
       [.94*w, .38*h, r*.48, .72], [.265*w, .19*h, r*.37, .6]]
}

export function pixelScale(w, h, dpr, low) {
  // Cap both axes and total allocation. No 4K buffers hidden under a mobile UI.
  return Math.min(dpr, low ? 1.25 : 1.8, 2560 / Math.max(w,h,1),
    Math.sqrt((low ? 920000 : 2200000) / Math.max(w*h,1)))
}

export const rays = 208, stride = 12, shells = 4

// Read the two handles and the end point of each cubic Bézier. The first
// point is always at the origin. The last three bytes are material properties.
export function readSplines(bytes) {
  if (bytes.byteLength !== shells * rays * stride) throw Error('Invalid firework geometry')
  return Array.from({length:shells}, (_, i) => new Uint8Array(bytes, i * rays * stride, rays * stride))
}
