// The opening-hours draft and what it may save, apart from the screen that draws
// it. A stored window past midnight stays as it is: kept, it blocks no save and
// is named in its notice; changed, it is a new window and refused like one.
import { DAYS, defaultZone } from './hours-time.js';
import { parseDay, parseTime } from '../../../core/src/hours-day.js';

export function draftFrom(site) {
  const h = site.hours || {};
  // A stored day is read by the server's one rule: a day it ignores is not shown open.
  const windows = (h.windows || []).map((w) => ({ ...w, day: parseDay(w.day) })).filter((w) => w.day !== null);
  const byDay = new Map(windows.map((w) => [w.day, w]));
  return { mode: h.mode === 'schedule' ? 'schedule' : 'always', tz: h.tz || defaultZone(site.site_url), capture: h.capture === true,
    days: DAYS.map((_, d) => {
      const w = byDay.get(d);
      const start = padTime(w?.start) || '09:00', end = padTime(w?.end) || '17:00';
      // A stored window past midnight is kept as it is; it is never a new one to refuse.
      const kept = w && end < start ? { start, end } : null;
      // Every window stored for the day: saved back unchanged while the day's shown window is unchanged.
      const stored = windows.filter((x) => x.day === d).map((x) => ({ day: d, start: x.start, end: x.end }));
      return { on: byDay.has(d), start, end, kept, stored };
    }) };
}

/**
 * A stored time ("H:MM" or "HH:MM") as zero-padded HH:MM, the one form the
 * screen compares; '' for anything else.
 * @param {unknown} v
 */
export function padTime(v) {
  // A time the server would refuse (99:99, 24:30) is no time: the day's default stands in.
  const mins = parseTime(v);
  return mins === null ? '' : `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

/** A list of times with the current one included where the list lacks it, in order. @param {string[]} list @param {string} value */
export function withTime(list, value) {
  return !value || list.includes(value) ? list : [...list, value].sort();
}

/** Whether a day still holds its stored window past midnight, unchanged. */
export const keptOvernight = (d) => !!d.kept && d.kept.start === d.start && d.kept.end === d.end;

/**
 * The stored windows past midnight that are kept, as words to show, joined; '' when none.
 * @param {any} h @param {(key:string, params?:object) => string} t
 */
export function overnightNotice(h, t) {
  return h.mode !== 'schedule' ? '' : h.days.map((d, i) => (d.on && keptOvernight(d)
    ? t('console.hours.notice.overnight', { day: t('console.hours.day.' + DAYS[i]), end: d.end, 'next-day': t('console.hours.day.' + DAYS[(i + 1) % 7]) }) : ''))
    .filter(Boolean).join(' ');
}

/** The refusal of a draft that may not be saved, or ''. @param {any} h @param {(key:string, params?:object) => string} t */
export function invalid(h, t) {
  // Only a schedule in force is judged: a day's draft never stops a save of answering around the clock.
  if (h.mode !== 'schedule') return '';
  const day = h.days.findIndex((d) => d.on && d.end <= d.start && !keptOvernight(d));
  return day < 0 ? '' : t('console.hours.error.end-before-start', { day: t('console.hours.day.' + DAYS[day]) });
}

/**
 * The windows a draft saves: a day whose shown window is unchanged keeps every
 * window stored for it; a changed day keeps every other window stored for it and
 * saves the shown window as now set, never losing a window the page does not show.
 * @param {any} h
 */
export function draftWindows(h) {
  return h.days.flatMap((d, day) => {
    if (!d.on) return [];
    // Outside a schedule a day whose times the server would refuse is not sent; inside one, invalid() holds the save.
    if (h.mode !== 'schedule' && d.end <= d.start && !keptOvernight(d)) return [];
    const shown = d.stored?.length ? d.stored[d.stored.length - 1] : null;
    if (shown && padTime(shown.start) === d.start && padTime(shown.end) === d.end) return d.stored;
    const others = shown ? d.stored.slice(0, -1) : [];
    return [...others, { day, start: d.start, end: d.end }];
  });
}

/**
 * The schedule a save of the closed message sends: the draft when it may be
 * saved, else the site's stored schedule. A draft the server would refuse never
 * takes the message down with it.
 * @param {any} h @param {any} record @param {(key:string, params?:object) => string} t
 */
export function scheduleForMessage(h, record, t) {
  if (h && !invalid(h, t)) return h;
  return record ? draftFrom(record) : null;
}
