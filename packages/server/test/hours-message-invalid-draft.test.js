// The closed message saves while the schedule draft on screen is one the server would refuse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import './helpers/browser-modules.js';
import { t } from '../../core/src/strings.js';
import { sanitiseHours } from '../../core/src/hours.js';

const { draftFrom, draftWindows, invalid, scheduleForMessage } = await import('../ui/console/screens/hours-rules.js');

const time = fc.integer({ min: 0, max: 47 }).map((n) => `${String(Math.floor(n / 2)).padStart(2, '0')}:${n % 2 ? '30' : '00'}`);

test('property: the schedule sent with the message is one the server keeps, whatever the draft on screen', () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 6 }), time, time, fc.constantFrom('schedule', 'always'), (day, start, end, mode) => {
    const stored = { mode: 'schedule', tz: 'UTC', capture: false, message: '', windows: [{ day: 1, start: '09:00', end: '17:00' }] };
    const record = { site_url: 'https://www.bakery.example/', hours: stored };
    const h = draftFrom(record);
    h.mode = mode;
    Object.assign(h.days[day], { on: true, start, end });
    const sent = scheduleForMessage(h, record, t);
    assert.ok(sent, 'no schedule to send');
    const body = { mode: sent.mode, tz: sent.tz, capture: sent.capture, message: 'We are closed.', windows: draftWindows(sent) };
    assert.equal(sanitiseHours(body, stored).ok, true, `${mode} ${day} ${start}-${end}: the message save is refused`);
    if (!invalid(h, t)) assert.equal(sent, h, 'a draft the server keeps is the one sent');
  }), { numRuns: 1000 });
});

test('every save of the opening hours judges its schedule before sending it', () => {
  const src = readFileSync(new URL('../ui/console/screens/hours.js', import.meta.url), 'utf8');
  const posts = [...src.matchAll(/api\('\/hours', \{ method: 'POST'/g)].map((m) => m.index);
  assert.ok(posts.length >= 2, 'the saves were not found');
  for (const at of posts) {
    const before = src.slice(0, at);
    const block = before.slice(before.lastIndexOf('queued(async () => {'));
    assert.match(block, /\binvalid\(h, t\)|\bscheduleForMessage\(h, record, t\)/, 'a save that sends a schedule it has not judged');
  }
});
