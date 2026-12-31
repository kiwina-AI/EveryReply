// A screen that edits one part of a stored list saves back every part it does
// not show: a day whose shown window is unchanged keeps every window stored for
// it, and a day the operator changes saves the window shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import './helpers/browser-modules.js';

const { draftFrom, draftWindows } = await import('../../../packages/server/ui/console/screens/hours-rules.js');

const ZONE = 'Europe/London';
const time = fc.integer({ min: 0, max: 23 }).map((h) => `${String(h).padStart(2, '0')}:00`);

/** A stored week: windows on any day, several a day. */
const storedWeek = fc.array(
  fc.record({ day: fc.integer({ min: 0, max: 6 }), start: time, end: time }).filter((w) => w.start < w.end),
  { minLength: 1, maxLength: 8 },
);

/** The windows stored for one day, in the order they are stored. */
const dayOf = (windows, day) => windows.filter((w) => w.day === day).map((w) => ({ day, start: w.start, end: w.end }));

test('property: saving an unchanged week keeps every window stored for every day', () => {
  fc.assert(fc.property(storedWeek, (windows) => {
    const draft = draftFrom({ hours: { tz: ZONE, windows } });
    const saved = draftWindows(draft);
    for (let day = 0; day < 7; day++) {
      const stored = dayOf(windows, day);
      const out = saved.filter((w) => w.day === day);
      assert.deepEqual(out, stored, `day ${day}: ${JSON.stringify(stored)} was saved as ${JSON.stringify(out)}`);
    }
  }), { numRuns: 300 });
});

/** The draft after the operator sets a day's times, as the screen's controls set them. */
function setDay(draft, day, start, end) {
  const copy = structuredClone(draft);
  copy.days[day].start = start;
  copy.days[day].end = end;
  return copy;
}

test('property: a day the operator changes keeps the windows it does not show and saves the shown one as set, and every other day keeps its windows', () => {
  fc.assert(fc.property(storedWeek, fc.integer({ min: 0, max: 6 }), time, time, (windows, day, start, end) => {
    fc.pre(start < end);
    const draft = draftFrom({ hours: { tz: ZONE, windows } });
    if (!draft.days[day].on) return;
    const shown = dayOf(windows, day).slice(-1)[0];
    fc.pre(!shown || shown.start !== start || shown.end !== end);
    const saved = draftWindows(setDay(draft, day, start, end));
    assert.deepEqual(saved.filter((w) => w.day === day), [...dayOf(windows, day).slice(0, -1), { day, start, end }], `the changed day ${day} saved ${JSON.stringify(saved.filter((w) => w.day === day))}`);
    for (let other = 0; other < 7; other++) {
      if (other === day) continue;
      assert.deepEqual(saved.filter((w) => w.day === other), dayOf(windows, other), `day ${other} lost its windows`);
    }
  }), { numRuns: 300 });
});

test("the bakery's Monday keeps its morning and afternoon windows when the week is saved unchanged", () => {
  const windows = [{ day: 1, start: '09:00', end: '12:00' }, { day: 1, start: '14:00', end: '17:00' }];
  const saved = draftWindows(draftFrom({ hours: { tz: ZONE, windows } }));
  assert.deepEqual(saved, windows, "a day's second window was dropped on saving");
});

test('the draft keeps the stored time zone, whatever zone the machine running it is in', () => {
  const draft = draftFrom({ hours: { tz: ZONE, windows: [{ day: 1, start: '09:00', end: '17:00' }] } });
  assert.equal(draft.tz, ZONE);
});
