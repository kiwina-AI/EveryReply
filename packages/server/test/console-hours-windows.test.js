// A day with several stored opening windows keeps every one of them through a save from the console.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/browser-modules.js';

const { draftFrom, draftWindows } = await import('../ui/console/screens/hours-rules.js');

test('an unchanged day saves all its windows; a changed day keeps the windows it does not show and saves the shown one as set', () => {
  const windows = [{ day: 1, start: '09:00', end: '12:00' }, { day: 1, start: '13:00', end: '17:00' }, { day: 2, start: '9:00', end: '17:00' }];
  const h = draftFrom({ site_url: 'https://www.bakery.example/', hours: { mode: 'schedule', tz: 'UTC', windows } });
  assert.deepEqual(draftWindows(h), windows);
  h.days[1].end = '18:00';
  assert.deepEqual(draftWindows(h), [windows[0], { day: 1, start: '13:00', end: '18:00' }, windows[2]]);
  h.days[1].on = false;
  assert.deepEqual(draftWindows(h), [windows[2]], 'a day turned off is closed');
});

test('property: a day whose end is not after its start never stops a save of answering around the clock, and is never sent', async () => {
  const fc = (await import('fast-check')).default;
  const { invalid } = await import('../ui/console/screens/hours-rules.js');
  const { TIMES } = await import('../ui/console/screens/hours-time.js');
  const t = (k) => k;
  fc.assert(fc.property(fc.integer({ min: 0, max: 6 }), fc.constantFrom(...TIMES), (day, at) => {
    const h = draftFrom({ site_url: 'https://www.bakery.example/', hours: { mode: 'schedule', tz: 'UTC', windows: [{ day: 3, start: '09:00', end: '17:00' }] } });
    h.days[day].on = true; h.days[day].start = at; h.days[day].end = at;
    assert.notEqual(invalid(h, t), '', 'a schedule in force is judged');
    h.mode = 'always';
    assert.equal(invalid(h, t), '');
    assert.ok(draftWindows(h).every((w) => w.end > w.start), JSON.stringify(draftWindows(h)));
  }));
});

test('every start time offered leaves a later time to end at', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../ui/console/screens/hours.js', import.meta.url), 'utf8');
  assert.match(src, /const STARTS = TIMES\.slice\(0, -1\);/);
  assert.match(src, /times\(withTime\(STARTS, day\.start\)/, 'the start list is not the list of starts that leave an end');
  const { TIMES } = await import('../ui/console/screens/hours-time.js');
  for (const s of TIMES.slice(0, -1)) assert.ok(TIMES.some((e) => e > s), s);
});
