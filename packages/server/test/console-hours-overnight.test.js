// A stored opening-hours window past midnight stays editable: kept as it is it
// blocks no save and is named in its notice; changed, it is refused as a new one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/browser-modules.js';
import { t } from '../../core/src/strings.js';

const { draftFrom, invalid, overnightNotice } = await import('../ui/console/screens/hours-rules.js');

test('a kept overnight window saves with the rest; a changed one is refused; the notice names it', () => {
  const site = { site_url: 'https://www.bakery.example/', hours: { mode: 'schedule', tz: 'UTC', capture: false, message: '',
    windows: [{ day: 5, start: '20:00', end: '02:00' }, { day: 1, start: '09:00', end: '17:00' }] } };
  const h = draftFrom(site);
  assert.equal(invalid(h, t), '', 'the kept window blocks nothing');
  assert.equal(overnightNotice(h, t), t('console.hours.notice.overnight', { day: t('console.hours.day.friday'), end: '02:00', 'next-day': t('console.hours.day.saturday') }));
  h.days[1].end = '18:00';
  assert.equal(invalid(h, t), '', 'another day changes freely');
  h.days[5].end = '03:00';
  assert.notEqual(invalid(h, t), '', 'a changed overnight window is a new one');
  assert.equal(overnightNotice(h, t), '');
});

test('every save of the opening hours runs in the one queue: a schedule save never sends a message older than the last one saved', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../ui/console/screens/hours.js', import.meta.url), 'utf8');
  const posts = [...src.matchAll(/api\('\/hours', \{ method: 'POST'/g)].map((m) => m.index);
  assert.ok(posts.length >= 2, 'the saves were not found');
  for (const at of posts) {
    const before = src.slice(0, at);
    const opened = before.lastIndexOf('queued(async () => {');
    assert.ok(opened >= 0 && !before.slice(opened).includes('\n}'), 'a save outside the queue');
  }
  assert.match(src, /message = storedMessages\.has\(scope\.site\) \? storedMessages\.get\(scope\.site\)/);
});

test('a stored time in any accepted form is compared and offered as the time it is', async () => {
  const fc = (await import('fast-check')).default;
  const { withTime } = await import('../ui/console/screens/hours-rules.js');
  const { TIMES } = await import('../ui/console/screens/hours-time.js');
  const text = (m, pad) => `${pad ? String(Math.floor(m / 60)).padStart(2, '0') : Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  fc.assert(fc.property(fc.integer({ min: 0, max: 1439 }), fc.integer({ min: 1, max: 1440 }), fc.boolean(), fc.boolean(), (a, b, pa, pb) => {
    fc.pre(b > a);
    const site = { site_url: 'https://www.bakery.example/', hours: { mode: 'schedule', tz: 'UTC', capture: false, message: '',
      windows: [{ day: 1, start: text(a, pa), end: text(b, pb) }] } };
    const h = draftFrom(site);
    assert.equal(invalid(h, t), '', `${text(a, pa)}-${text(b, pb)} is a valid stored window`);
    assert.ok(withTime(TIMES, h.days[1].start).includes(h.days[1].start));
  }), { numRuns: 2000 });
});

test('property: the console keeps a stored window exactly when the server keeps it, and refuses the rest before sending', async () => {
  const fc = (await import('fast-check')).default;
  const { sanitiseHours } = await import('../../core/src/hours.js');
  const time = fc.integer({ min: 0, max: 47 }).map((n) => `${String(Math.floor(n / 2)).padStart(2, '0')}:${n % 2 ? '30' : '00'}`);
  fc.assert(fc.property(time, time, (start, end) => {
    const stored = { mode: 'schedule', tz: 'UTC', capture: false, message: '', windows: [{ day: 1, start, end }] };
    const h = draftFrom({ site_url: 'https://www.bakery.example/', hours: stored });
    const console = invalid(h, t) === '';
    const server = sanitiseHours(stored, stored).ok === true;
    assert.equal(console, server, `${start}-${end}: the console ${console ? 'sends' : 'refuses'} what the server ${server ? 'keeps' : 'refuses'}`);
  }), { numRuns: 400 });
});
