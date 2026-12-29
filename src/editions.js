import { defaultLook } from './look-format.js'
import { themes, packFor } from './look-themes.js'

// Unlike a palette, an edition is a complete, independently shareable v1 look.
const recipes = [
  ['birthday', '스무 살 생일', 1, 'rounded', '20살 생일 축하한다 얘들아 ㅋ', '우리의 스무 살', '우리 앞으로도 매일 행복하자!', ['bow', 'cake', 'heart', 'crown', 'cherry']],
  ['lucky', '행운 수집가', 2, 'rounded', '올해는 다 잘될 거야', '행운을 빌어요', '우리의 행운은 이제 시작이야!'],
  ['orbit', '우주 우체국', 3, 'default', '', '우주 우체국', '너에게 보낸 소원이 도착했어!'],
  ['picnic', '버터 한 조각', 4, 'serif', '새해 첫 소풍', '햇살 가득한 날', '올해도 자주 만나자!'],
  ['cherry', '첫사랑 소다', 5, 'default', '사랑해, 올해도!', '너와 나의 새해', '한 해 더 같이 걷자!'],
  ['midnight', '서울의 자정', 0, 'default', '', '새해 카운트다운', '새해 복 많이 받으세요!'],
]

export const editions = recipes.map(([id, name, theme, font, title, brand, greeting, decals]) => {
  const { colors, effects, pack } = themes[theme]
  return { id, name, look: { ...defaultLook(), title, brand, greeting, font, colors, effects, stickers: packFor(decals ?? pack) } }
})

export function publicLook(current) {
  // A previously selected font and a title under a logo can both be invisible.
  return { ...current, title: current.logo ? '' : current.title,
    customFont: current.font === 'custom' ? current.customFont : null }
}
