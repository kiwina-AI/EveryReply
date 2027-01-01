import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { sanitiseHours, isOpenNow, closedMessage, parseTime, checkZone, MAX_WINDOWS } from '../src/hours.js';
import { t } from '../src/strings.js';

// 2026-12-01 is a Tuesday (day 2).
const at = (h, m = 0, d = 1) => Date.UTC(2026, 11, d, h, m);
const W = (day, start, end) => ({ day, start, end });
const sched = (windows, tz = 'UTC', extra = {}) => ({ mode: 'schedule', tz, windows, capture: false, message: '', ...extra });

test('times: H:MM or HH:MM, 00:00 to 24:00, minutes 00-59', () => {
  assert.deepEqual(['0:00', '09:30', '24:00', '23:59'].map(parseTime), [0, 570, 1440, 1439]);
  for (const bad of ['24:01', '9:60', '9:5', '25:00', 'x', 930, null]) assert.equal(parseTime(bad), null, String(bad));
});

test('property: parseTime accepts exactly the valid minute counts', () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 30 }), fc.integer({ min: 0, max: 99 }), (h, m) => {
    const v = parseTime(`${h}:${String(m).padStart(2, '0')}`);
    const valid = m <= 59 && (h < 24 || (h === 24 && m === 0));
    return valid ? v === h * 60 + m : v === null;
  }));
});

test('zones: IANA names, UTC and GMT accepted; offsets, abbreviations and unknown names refused', () => {
  assert.deepEqual(checkZone(''), { ok: true, tz: 'Asia/Jerusalem' });
  for (const z of ['UTC', 'GMT', 'Europe/London']) assert.equal(checkZone(z).ok, true, z);
  for (const z of ['Etc/UTC', 'Etc/GMT', 'Etc/GMT+0']) assert.equal(checkZone(z).ok, true, z);
  for (const z of ['+03:00', '-5', 'EST', 'IST', 'Etc/GMT+5', 'Etc/GMT-14', 'etc/gmt-2']) assert.deepEqual(checkZone(z), { ok: false, error: t('api.error.hours.tz-offset', { tz: z }) });
  assert.deepEqual(checkZone('Mars/Olympus'), { ok: false, error: t('api.error.hours.tz-unknown', { tz: 'Mars/Olympus' }) });
});

test('a window with an invalid day or time is refused, not dropped', () => {
  for (const w of [W(7, '09:00', '17:00'), W(-1, '09:00', '17:00'), W(1, '9:60', '17:00'), W(1, '09:00', 'noon'), {}]) {
    assert.deepEqual(sanitiseHours(sched([W(1, '09:00', '17:00'), w]), null), { ok: false, error: t('api.error.hours.invalid') }, JSON.stringify(w));
  }
});

test('start equal to end and end before start are refused with the day named', () => {
  assert.deepEqual(sanitiseHours(sched([W(1, '09:00', '09:00')]), null), { ok: false, error: t('api.error.hours.same-times', { day: t('api.error.hours.day-name.monday') }) });
  assert.deepEqual(sanitiseHours(sched([W(5, '22:00', '02:00')]), null), { ok: false, error: t('api.error.hours.overnight', { day: t('api.error.hours.day-name.friday') }) });
});

test('an overnight window already stored is kept on resubmission; start equal to end never is', () => {
  const stored = sched([W(5, '22:00', '02:00'), W(6, '10:00', '10:00')]);
  const ok = sanitiseHours(sched([W(5, '22:00', '02:00'), W(1, '09:00', '17:00')]), stored);
  assert.equal(ok.ok, true);
  assert.equal(sanitiseHours(sched([W(6, '10:00', '10:00')]), stored).ok, false);
  assert.equal(sanitiseHours(sched([W(4, '22:00', '02:00')]), stored).ok, false);
});

test('more than 336 windows or a missing hours field is "invalid open hours"', () => {
  const many = Array.from({ length: MAX_WINDOWS + 1 }, () => W(1, '09:00', '10:00'));
  assert.deepEqual(sanitiseHours(sched(many), null), { ok: false, error: t('api.error.hours.invalid') });
  assert.deepEqual(sanitiseHours(undefined, null), { ok: false, error: t('api.error.hours.invalid') });
  assert.deepEqual(sanitiseHours(null, null), { ok: true, hours: null });
});

test('mode, capture and message are normalised', () => {
  const r = sanitiseHours({ mode: 'weird', tz: 'UTC', windows: [W(1, '9:00', '17:00')], capture: 'true', message: `  ${'m'.repeat(400)} ` }, null);
  assert.equal(r.ok, true);
  assert.deepEqual([r.hours.mode, r.hours.capture, r.hours.message.length, r.hours.windows[0].start], ['always', false, 300, '9:00']);
});

test('evaluation: always open outside schedule mode; closed with no windows', () => {
  assert.equal(isOpenNow(null, at(3)), true);
  assert.equal(isOpenNow({ mode: 'always', windows: [] }, at(3)), true);
  assert.equal(isOpenNow(sched([]), at(3)), false);
});

test('evaluation: start inclusive, end exclusive, in the site zone', () => {
  const h = sched([W(2, '09:00', '17:00')]);
  assert.equal(isOpenNow(h, at(9)), true);
  assert.equal(isOpenNow(h, at(8, 59)), false);
  assert.equal(isOpenNow(h, at(17)), false);
  assert.equal(isOpenNow(h, at(12, 0, 2)), false, 'Wednesday');
  const ny = sched([W(2, '09:00', '17:00')], 'America/New_York');
  assert.equal(isOpenNow(ny, at(12)), false, '07:00 in New York');
  assert.equal(isOpenNow(ny, at(15)), true, '10:00 in New York');
});

test('a stored legacy overnight window runs into the early hours of the next day', () => {
  const h = sched([W(1, '22:00', '02:00')]);
  assert.equal(isOpenNow(h, at(1)), true, 'Tuesday 01:00');
  assert.equal(isOpenNow(h, at(2)), false, 'Tuesday 02:00');
  assert.equal(isOpenNow(h, Date.UTC(2026, 10, 30, 23)), true, 'Monday 23:00');
});

test('an unknown zone at evaluation means open, never an error', () => {
  assert.equal(isOpenNow(sched([W(0, '09:00', '10:00')], 'Mars/Olympus'), at(3)), true);
});

test('property: evaluation never throws on any stored value', () => {
  fc.assert(fc.property(fc.anything(), fc.integer({ min: 0, max: 4e12 }), (v, ms) => typeof isOpenNow(v, ms) === 'boolean'));
  fc.assert(fc.property(fc.anything(), (v) => { const r = sanitiseHours(v, null); return typeof r.ok === 'boolean'; }));
});

test('property: an accepted ordinary window is open exactly from start to end on its day', () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 1439 }), fc.integer({ min: 1, max: 1440 }), fc.integer({ min: 0, max: 1439 }), (day, s, len, probe) => {
    const e = Math.min(1440, s + len);
    if (e <= s) return true;
    const fmt = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
    const r = sanitiseHours(sched([W(day, fmt(s), fmt(e))]), null);
    if (!r.ok) return false;
    const base = Date.UTC(2026, 10, 29 + day); // 2026-11-29 is a Sunday
    return isOpenNow(r.hours, base + probe * 60_000) === (probe >= s && probe < e);
  }), { numRuns: 300 });
});

test('the closed message never promises a reply; a custom message wins', () => {
  assert.equal(closedMessage({ capture: true }), t('answer.en.closed.capture'));
  assert.equal(closedMessage({ capture: false }), t('answer.en.closed.default'));
  assert.equal(closedMessage({ capture: true, message: ' Back soon ' }), 'Back soon');
});

test('windows that are not a list are refused, never taken as no windows', () => {
  for (const windows of ['garbage', {}, 7, true]) {
    const r = sanitiseHours({ mode: 'schedule', tz: 'UTC', windows });
    assert.equal(r.ok, false, JSON.stringify(windows));
  }
  assert.equal(sanitiseHours({ mode: 'schedule', tz: 'UTC', windows: [] }).ok, true);
  assert.equal(sanitiseHours({ mode: 'always', tz: 'UTC' }).ok, true);
});

test('property: a stored window whose start equals its end opens no minute of the week', () => {
  const time = fc.integer({ min: 0, max: 1439 }).map((n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`);
  fc.assert(fc.property(fc.integer({ min: 0, max: 6 }), time, fc.integer({ min: 0, max: 7 * 1440 - 1 }), (day, hm, minute) => {
    const when = Date.UTC(2026, 10, 29) + minute * 60000; // 2026-11-29 is a Sunday.
    assert.equal(isOpenNow(sched([W(day, hm, hm)]), when), false, `${day} ${hm}-${hm} is open at minute ${minute} of the week`);
  }), { numRuns: 500 });
});
