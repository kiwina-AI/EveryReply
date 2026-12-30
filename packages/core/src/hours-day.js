// The reading of a stored opening-hours day and time: a day is a number, or a
// single digit in text, from 0 (Sunday) to 6 (Saturday); a time is H:MM from 00:00 to 24:00.

/** @param {unknown} v @returns {number|null} */
export function parseDay(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d\s*$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 6 ? n : null;
}

/** Minutes from "H:MM" or "HH:MM", 00:00 to 24:00, or null. @param {unknown} v */
export function parseTime(v) {
  if (typeof v !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (min > 59 || h > 24 || (h === 24 && min !== 0)) return null;
  return h * 60 + min;
}
