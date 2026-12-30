// A day with several stored opening windows keeps every one of them through a save from the console.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/browser-modules.js';

const { draftFrom, draftWindows } = await import('../ui/console/screens/hours-rules.js');

test('an unchanged day saves all its windows; a changed day saves the one shown', () => {
  const windows = [{ day: 1, start: '09:00', end: '12:00' }, { day: 1, start: '13:00', end: '17:00' }, { day: 2, start: '9:00', end: '17:00' }];
  const h = draftFrom({ site_url: 'https://www.bakery.example/', hours: { mode: 'schedule', tz: 'UTC', windows } });
  assert.deepEqual(draftWindows(h), windows);
  h.days[1].end = '18:00';
  assert.deepEqual(draftWindows(h), [{ day: 1, start: '13:00', end: '18:00' }, windows[2]]);
});
