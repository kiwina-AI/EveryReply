// A value read from the store is turned into its own type before it is
// compared: an opening-hours day stored as text is the same day as the number,
// and the day shows the hours that were saved for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import './helpers/browser-modules.js';

const { draftFrom } = await import('../../../packages/server/ui/console/screens/hours-rules.js');
const { DAYS } = await import('../../../packages/server/ui/console/screens/hours-time.js');

const BAKERY = { id: 'bakery', name: 'Bakery', site_url: 'https://www.bakery.example/' };

/** The bakery's site with one opening-hours window stored for one day. */
const siteWith = (day, start = '09:00', end = '12:00') => ({
  ...BAKERY,
  hours: { mode: 'schedule', tz: 'Asia/Jerusalem', capture: false, windows: [{ day, start, end }] },
});

test('a day stored as text shows the hours saved for it', () => {
  for (let d = 0; d < DAYS.length; d++) {
    const asText = draftFrom(siteWith(String(d))).days[d];
    const asNumber = draftFrom(siteWith(d)).days[d];
    assert.equal(asText.on, true, `${DAYS[d]} stored as text showed closed`);
    assert.deepEqual({ on: asText.on, start: asText.start, end: asText.end },
      { on: asNumber.on, start: asNumber.start, end: asNumber.end },
      `${DAYS[d]} stored as text differs from the same day stored as a number`);
  }
});

test('every day of the week reads the same from either form', () => {
  fc.assert(fc.property(
    fc.integer({ min: 0, max: 6 }),
    fc.constantFrom('08:00', '09:30', '13:00'),
    fc.constantFrom('12:00', '17:00', '23:30'),
    fc.boolean(),
    (day, start, end, asText) => {
      const draft = draftFrom(siteWith(asText ? String(day) : day, start, end));
      assert.equal(draft.days[day].on, true, `${DAYS[day]} showed closed`);
      assert.equal(draft.days[day].start, start, 'the opening time was not the one stored');
      assert.equal(draft.days[day].end, end, 'the closing time was not the one stored');
      for (let other = 0; other < DAYS.length; other++) {
        if (other !== day) assert.equal(draft.days[other].on, false, `${DAYS[other]} showed open with nothing stored for it`);
      }
    },
  ), { numRuns: 200 });
});

test('a day stored as something that names no day shows closed', () => {
  for (const day of ['monday', '', null, undefined, 7, -1, 'NaN', {}]) {
    const draft = draftFrom(siteWith(day));
    assert.deepEqual(draft.days.map((d) => d.on), [false, false, false, false, false, false, false],
      `a window stored for the day ${JSON.stringify(day)} opened a day of the week`);
  }
});

test('every window of a day is still carried back unchanged', () => {
  const site = { ...BAKERY, hours: { mode: 'schedule', tz: 'Asia/Jerusalem', capture: false,
    windows: [{ day: '1', start: '09:00', end: '12:00' }, { day: '1', start: '14:00', end: '17:00' }] } };
  const monday = draftFrom(site).days[1];
  assert.equal(monday.stored.length, 2, 'both windows stored for Monday are carried back');
});
