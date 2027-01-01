const HOUR = 3_600_000;
const KST_OFFSET = 9 * HOUR;
const FINAL_MS = 10_000;

export function splitTime(ms) {
  return [
    Math.floor(ms / (24 * HOUR)),
    Math.floor(ms / HOUR) % 24,
    Math.floor(ms / 60_000) % 60,
    Math.floor(ms / 1_000) % 60,
    ms % 1_000,
  ].map((value, index) => String(value).padStart(index === 4 ? 3 : 2, '0'));
}

export function getState(now, previewStart = null, musicPreview = false) {
  // Shift once so UTC calendar operations always use Seoul's date.
  const seoulTime = now + KST_OFFSET;
  const currentYear = new Date(seoulTime).getUTCFullYear();
  if (seoulTime - Date.UTC(currentYear, 0, 1) < 30_000) {
    return { year: currentYear, phase: 'celebrate', remaining: 0, preview: false };
  }

  const year = currentYear + 1;
  const remaining = Date.UTC(year, 0, 1) - seoulTime;
  if (remaining <= FINAL_MS) {
    return { year, phase: 'final', remaining, preview: false };
  }

  if (previewStart !== null) {
    const elapsed = now - previewStart;
    // The clock demo is timed. A music rehearsal stays up until dismissed.
    if (elapsed >= 0 && (musicPreview || elapsed < FINAL_MS + 5_000)) {
      return {
        year,
        phase: elapsed < FINAL_MS ? 'final' : 'celebrate',
        remaining: Math.max(0, FINAL_MS - elapsed),
        preview: true,
      };
    }
  }
  return { year, phase: 'countdown', remaining, preview: false };
}
