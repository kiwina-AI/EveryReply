// A page's own content policy never reaches the Preview; an opening-hours day stored as text is the same day.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/browser-modules.js';
import { sanitisePreview } from '../src/preview/sanitise.js';

const { draftFrom, draftWindows } = await import('../ui/console/screens/hours-rules.js');

test('a page\'s Content-Security-Policy meta is removed from the Preview', () => {
  const out = sanitisePreview('<html><head><meta http-equiv="Content-Security-Policy" content="script-src \'none\'"><title>Bakery</title></head><body>Bread</body></html>', { base: 'https://www.bakery.example/', widgetUrl: 'https://assistant.bakery.example/widget.js?id=1' });
  assert.ok(typeof out === 'string' && out.includes('Bread'), 'the page is kept');
  assert.ok(!/content-security-policy/i.test(out));
});

test('a day stored as text shows as open and is saved back', () => {
  const windows = [{ day: '1', start: '09:00', end: '17:00' }];
  const h = draftFrom({ site_url: 'https://www.bakery.example/', hours: { mode: 'schedule', tz: 'UTC', windows } });
  assert.equal(h.days[1].on, true);
  assert.deepEqual(draftWindows(h), [{ day: 1, start: '09:00', end: '17:00' }]);
});

test('every content policy meta a page carries, report-only included, is removed from the Preview', () => {
  for (const equiv of ['Content-Security-Policy-Report-Only', ' content-security-policy-report-only ', 'CONTENT-SECURITY-POLICY']) {
    const out = sanitisePreview(`<html><head><meta http-equiv="${equiv}" content="default-src 'none'; report-uri https://collect.example/r"><title>Bakery</title></head><body>Bread</body></html>`, { base: 'https://www.bakery.example/', widgetUrl: 'https://assistant.bakery.example/widget.js?id=1' });
    assert.ok(typeof out === 'string' && out.includes('Bread'), 'the page is kept');
    assert.ok(!/content-security-policy|collect\.example/i.test(out), equiv);
  }
});
