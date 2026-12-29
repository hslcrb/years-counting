import { defaultLook } from './look-format.js'

export const stickers = {
  bow: '리본', heart: '하트', crown: '왕관', cherry: '체리', spark: '반짝이', planet: '행성',
  butterfly: '나비', clover: '클로버', frog: '개구리', flower: '데이지', tape: '테이프', cake: '케이크',
}

export const themes = [
  { name: '서울의 자정', colors: defaultLook().colors, effects: 'fireworks', pack: [] },
  {
    name: '딸기 공주', colors: { sky: '#ffd5e8', card: '#fff5f9', accent: '#ff75ad', text: '#71123f' },
    effects: 'stars', pack: ['bow', 'crown', 'heart', 'spark', 'cherry'],
  },
  {
    name: '늪지의 왕자', colors: { sky: '#142e18', card: '#354d22', accent: '#b0ea57', text: '#f4ffd4' },
    effects: 'stars', pack: ['clover', 'frog', 'flower', 'crown', 'clover'],
  },
  {
    name: '토성의 밤', colors: { sky: '#180d36', card: '#392268', accent: '#9154ff', text: '#f7eaff' },
    effects: 'fireworks', pack: ['planet', 'butterfly', 'spark', 'heart', 'spark'],
  },
  {
    name: '버터 케이크', colors: { sky: '#ffefaf', card: '#fffcdf', accent: '#7aa8ff', text: '#233d91' },
    effects: 'off', pack: ['cake', 'flower', 'tape', 'cherry', 'spark'],
  },
  {
    name: '체리 소다', colors: { sky: '#4b0012', card: '#761331', accent: '#de2146', text: '#fff4eb' },
    effects: 'stars', pack: ['cherry', 'heart', 'bow', 'spark', 'heart'],
  },
]

export function packFor(pack) {
  // Compose in safe bands above and below the board on both tall and wide displays.
  const layout = [[15, 25, 16, -16], [82, 23, 18, 14], [89, 79, 12, 15],
    [28, 15, 8, 10], [9, 77, 12, -14]]
  return pack.map((src, i) => {
    const [x, y, size, angle] = layout[i]
    return { src, x, y, size, angle, flip: false }
  })
}
