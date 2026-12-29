// Only the comparison copy is folded. Displayed text is never rewritten.
// NFKC also composes decomposed Hangul and folds full-width Latin characters.
export function compact(text) {
  const letters = text.normalize('NFKC').toLowerCase().replace(/[\p{Z}\p{P}\p{C}\p{M}\p{S}\s]/gu, '');
  // Emoji-only messages should not all have the same fingerprint.
  return letters || text.normalize('NFKC').replace(/[\p{Z}\p{C}\p{M}\s]/gu, '');
}

// Match threats and attacks, not subjects of conversation. Keep the patterns
// bounded because these run on every message and public preset.
export function isAbusive(text) {
  const value = compact(text);
  return /(?:개|씹|씨발|시발|병신|미친)(?:새끼|색끼|새키|색기|자식|년아|놈)|(?:병신|등신|멍청이|또라이)(?:아|들|이네|인가|같|$)|지랄하지마|좆까|닥쳐|뒈져|죽어라|죽여버(?:릴|려|리|린)|죽이겠|자살해(?:라|$)/u.test(value)
    || /(?:너|니가|니들|느그|당신|새끼|새꺄|놈들|년들|다들|다같이|모두|전부|신자|교인|교도|종교|종교인|정당|정치인|지지자|당원|유권자|국민)(?:희|들|은|는|이|가|도|다|그냥|진짜|같은|완전|존나|전부|모두){0,6}(?:쓰레기|기생충|벌레|개돼지|병신|등신|멍청|꺼져|죽어(?:$|라)|죽여|뒤져|박멸|몰살)/u.test(value)
    || /^(?:꺼져|(?:다)?죽어|뒤져|ᄇᄉ|ᄉᄇ|시발|씨발|개자식)$/u.test(value)
    || /(?:killyourself|fuckyou|godiescum|youshoulddie|youare(?:trash|vermin)|youre(?:trash|vermin))/.test(value);
}
