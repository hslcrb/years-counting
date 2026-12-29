// Keep user lettering as text, including punctuation resembling tags.
export function paintStickerText(parent, item) {
  if (!parent.firstChild) {
    parent.classList.add('letter-sticker')
    parent.append(document.createElement('span'))
  }
  const text = parent.firstChild
  if (text.textContent !== item.text) text.textContent = item.text
  text.style.color = item.color
  // Conservative square layout for up to 24 Hangul glyphs; cqw tracks resizing.
  const columns = Math.max(2, Math.ceil(Math.sqrt([...item.text].length)))
  text.style.fontSize = 87 / columns + 'cqw'
}
