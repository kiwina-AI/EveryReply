// Opening hours: validation of a submitted schedule and evaluation at question
// time. A window with an invalid day or time is refused, not dropped; an overnight window already
// stored is kept unchanged but start equal to end never is. An
// unknown zone at evaluation means open, never closed.
import { t } from './strings.js';
import { cutText } from './cut.js';
import { parseDay, parseTime } from './hours-day.js';

export const DEFAULT_TZ = 'Asia/Jerusalem';
export const MAX_WINDOWS = 336;
export const MAX_MESSAGE = 300;
const DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export { parseTime };

/** @param {string} tz */
function zoneKnown(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch {
    return false; // RangeError, the runtime does not know the zone
  }
}

/** @returns {{ok:true, tz:string}|{ok:false, error:string}} */
export function checkZone(input) {
  const tz = typeof input === 'string' && input.trim() ? input.trim() : DEFAULT_TZ;
  const plain = tz === 'UTC' || tz === 'GMT';
  // Etc/GMT+5 names a fixed offset as an IANA name does: wrong for half the year like +05:00.
  if (!plain && (/^[+-]/.test(tz) || !tz.includes('/') || /^Etc\/GMT[+-]0*[1-9]/i.test(tz))) return { ok: false, error: t('api.error.hours.tz-offset', { tz }) };
  if (!zoneKnown(tz)) return { ok: false, error: t('api.error.hours.tz-unknown', { tz }) };
  return { ok: true, tz };
}

/** @param {number} day */
function dayName(day) { return t(`api.error.hours.day-name.${DAY_KEYS[day]}`); }

/**
 * Validate a submitted hours object against the stored one.
 * @param {unknown} input the request's hours field (undefined when absent)
 * @param {any} stored the site's stored hours or null
 * @returns {{ok:true, hours:object|null}|{ok:false, error:string}}
 */
export function sanitiseHours(input, stored) {
  if (input === null) return { ok: true, hours: null };
  if (input === undefined || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: t('api.error.hours.invalid') };
  const h = /** @type {any} */ (input);
  const zone = checkZone(h.tz);
  if (zone.ok === false) return { ok: false, error: zone.error };
  if (h.windows !== undefined && h.windows !== null && !Array.isArray(h.windows)) return { ok: false, error: t('api.error.hours.invalid') };
  const list = Array.isArray(h.windows) ? h.windows : [];
  if (list.length > MAX_WINDOWS) return { ok: false, error: t('api.error.hours.invalid') };
  const kept = Array.isArray(stored?.windows) ? stored.windows : [];
  const windows = [];
  for (const w of list) {
    const day = parseDay(w?.day), start = parseTime(w?.start), end = parseTime(w?.end);
    if (day === null || start === null || end === null) return { ok: false, error: t('api.error.hours.invalid') };
    if (start === end) return { ok: false, error: t('api.error.hours.same-times', { day: dayName(day) }) };
    if (end < start) {
      const legacy = kept.some((k) => parseDay(k?.day) === day && parseTime(k?.start) === start && parseTime(k?.end) === end);
      if (!legacy) return { ok: false, error: t('api.error.hours.overnight', { day: dayName(day) }) };
    }
    windows.push({ day, start: String(w.start).trim(), end: String(w.end).trim() });
  }
  const message = typeof h.message === 'string' ? cutText(h.message.trim(), MAX_MESSAGE) : '';
  return { ok: true, hours: { mode: h.mode === 'schedule' ? 'schedule' : 'always', tz: zone.tz, windows, capture: h.capture === true, message } };
}

/** Weekday and minute of the day in a zone, or null when the zone is unreadable. */
export function localTime(tz, nowMs) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(nowMs));
    const get = (type) => parts.find((p) => p.type === type)?.value;
    const wd = WEEKDAYS[get('weekday')];
    const minute = (Number(get('hour')) % 24) * 60 + Number(get('minute'));
    return wd === undefined || !Number.isFinite(minute) ? null : { wd, minute };
  } catch {
    return null; // the zone is unknown to this runtime
  }
}

/**
 * Open now? Not in schedule mode: open. Schedule with no valid window: closed.
 * Start inclusive, end exclusive; a stored legacy window with end <= start runs
 * from start on its day into the next day before end.
 * @param {any} hours @param {number} nowMs
 */
export function isOpenNow(hours, nowMs) {
  if (!hours || hours.mode !== 'schedule') return true;
  const windows = (Array.isArray(hours.windows) ? hours.windows : [])
    .map((w) => ({ day: parseDay(w?.day), start: parseTime(w?.start), end: parseTime(w?.end) }))
    // A window whose start equals its end is ambiguous and is never written; a stored one opens nothing.
    .filter((w) => w.day !== null && w.start !== null && w.end !== null && w.start !== w.end);
  if (windows.length === 0) return false;
  const tz = typeof hours.tz === 'string' && hours.tz.trim() ? hours.tz.trim() : DEFAULT_TZ;
  const now = localTime(tz, nowMs);
  if (!now) return true;
  const prev = (now.wd + 6) % 7;
  return windows.some((w) => (w.end > w.start
    ? w.day === now.wd && now.minute >= w.start && now.minute < w.end
    : (w.day === now.wd && now.minute >= w.start) || (w.day === prev && now.minute < w.end)));
}

/**
 * The visitor's closed message; nothing may promise a reply. The default never
 * says a question was saved when it was not: saved is the capture setting unless
 * the caller knows this question was not kept.
 * @param {any} hours @param {{saved?:boolean}} [o]
 */
export function closedMessage(hours, o = {}) {
  const custom = typeof hours?.message === 'string' ? cutText(hours.message.trim(), MAX_MESSAGE) : '';
  if (custom) return custom;
  const saved = hours?.capture === true && o.saved !== false;
  return t(saved ? 'answer.en.closed.capture' : 'answer.en.closed.default');
}
