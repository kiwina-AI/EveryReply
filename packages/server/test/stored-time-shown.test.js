// A value in the store that the server would refuse never reaches a screen as
// though it were real: the console reads every stored day and time through the
// server's one rule, shows the day's default in place of an impossible one, and
// never refuses a save over a value it is showing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import '../../../packages/server/test/helpers/browser-modules.js';
// The server's one rule for a stored time is handed out by hours.js, whichever module holds it.
import { parseTime } from '../../../packages/core/src/hours.js';
import { parseDay } from '../../../packages/core/src/hours-day.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const t = (/** @type {string} */ key) => key;
/** Times no installation can act on, as a store can nevertheless hold them. */
const IMPOSSIBLE = ['99:99', '24:30', '25:00', '09:60', '-1:00', '9:5', '', 'nine', '09:00:00', '0900'];
const siteWith = (start, end = '17:00', day = 1) => ({
  site_url: 'https://www.bakery.example',
  hours: { mode: 'schedule', tz: 'UTC', capture: false, windows: [{ day, start, end }] },
});

const screens = async () => import('../../../packages/server/ui/console/screens/hours-rules.js');

test("an impossible stored time is shown as the day's default, not as itself", async () => {
  const { draftFrom } = await screens();
  for (const start of IMPOSSIBLE) {
    const shown = draftFrom(siteWith(start)).days[1].start;
    assert.notEqual(shown, start, `the screen shows ${JSON.stringify(start)}, a time the server refuses`);
    assert.equal(parseTime(shown) !== null, true, `the screen shows ${JSON.stringify(shown)}, which is no time at all`);
  }
});

test('an impossible stored time never refuses the save of the day it is on', async () => {
  const { draftFrom, invalid, keptOvernight } = await screens();
  for (const start of IMPOSSIBLE) {
    const draft = draftFrom(siteWith(start));
    assert.equal(invalid(draft, t), '', `a stored ${JSON.stringify(start)} refuses the save as it stands`);
    assert.equal(keptOvernight(draft.days[1]), false, `a stored ${JSON.stringify(start)} is treated as a window past midnight`);
    // The operator picks a new closing time, as the screen lets them.
    draft.days[1].end = '18:00';
    assert.equal(invalid(draft, t), '', `a stored ${JSON.stringify(start)} refuses the save once a closing time is picked`);
  }
});

test('a real stored window is still kept, and a window past midnight is still kept as it stands', async () => {
  const { draftFrom, invalid, keptOvernight } = await screens();
  const plain = draftFrom(siteWith('09:00', '17:00'));
  assert.equal(plain.days[1].start, '09:00', 'a real stored time is shown as it is');
  assert.equal(invalid(plain, t), '', 'a real stored window saves');
  const overnight = draftFrom(siteWith('22:00', '02:00'));
  assert.equal(keptOvernight(overnight.days[1]), true, 'a stored window past midnight is kept as it stands');
  assert.equal(draftFrom(siteWith('8:00')).days[1].start, '08:00', 'a stored time is shown zero-padded');
});

test('whatever a store holds for a day and a time, the screen shows a real one and saves', async () => {
  const { draftFrom, invalid } = await screens();
  await fc.assert(fc.asyncProperty(
    fc.oneof(fc.string(), fc.integer({ min: -99, max: 99 }), fc.constant(null), fc.constant(undefined), fc.constantFrom(...IMPOSSIBLE)),
    fc.oneof(fc.string(), fc.integer({ min: -9, max: 20 }), fc.constantFrom(0, 1, 6, '3')),
    async (start, day) => {
      const draft = draftFrom(siteWith(start, '17:00', day));
      const d = parseDay(day);
      const shown = draft.days[d === null ? 1 : d];
      assert.ok(parseTime(shown.start) !== null, `the screen shows ${JSON.stringify(shown.start)}, which is no time at all`);
      assert.equal(invalid(draft, t), '', 'a stored value refuses the save as it stands');
    },
  ), { numRuns: 200 });
});

test("every console screen reads a stored day or time through the server's one rule", () => {
  const bad = [];
  const dir = join(ROOT, 'packages/server/ui/console');
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) {
        const text = readFileSync(p, 'utf8');
        const path = relative(ROOT, p).split('\\').join('/');
        // A screen that reads a time out of a stored row must read it by the one rule.
        if (/\(\\d\{1,2\}\):\(\\d\{2\}\)/.test(text) && !/parseTime/.test(text)) bad.push(`${path}: reads a stored time by a rule of its own`);
        if (/\bw\.day\b|\bwindow\.day\b/.test(text) && !/parseDay/.test(text)) bad.push(`${path}: reads a stored day by a rule of its own`);
      }
    }
  };
  walk(dir);
  assert.deepEqual(bad, [], "a console screen reads a stored day or time by a rule of its own");
});
