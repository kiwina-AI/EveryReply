// The Curated answers screen of a website with no curated answers carries, under
// AI Generate and Add, the line the string table holds for that state; once an
// answer exists the line is gone. The stored list decides, at a desktop and a
// phone width.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';

const LINE = JSON.parse(readFileSync(new URL('../../core/strings.json', import.meta.url), 'utf8'))['console.curated-answers.generate.empty-hint'];
const empty = (base) => Object.fromEntries(Object.entries(base).filter(([k]) => /^GET .*\/overrides$/.test(k))
  .map(([k, f]) => [k, () => ({ ...f(), overrides: [] })]));

for (const width of [1280, 390]) {
  browserTest(`the line under the buttons follows whether curated answers exist, at ${width} px`, { timeout: 120000 }, async () => {
    assert.ok(LINE, 'the string table holds no line');
    const browser = await launchChromium();
    const seen = {};
    for (const [what, over] of [['none', empty], ['some', {}]]) {
      const c = await startFixtureConsole({}, over);
      try {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        await page.goto(`${c.base}/#answers`);
        await page.waitForSelector('#suggest', { timeout: 20000 });
        await page.waitForTimeout(800);
        seen[what] = await page.evaluate((line) => {
          const m = document.getElementById('suggestmsg');
          const b = document.getElementById('suggest').getBoundingClientRect();
          if (!m || m.hidden || !m.textContent.includes(line)) return { shown: false, rows: document.querySelectorAll('#overrides .ca-row').length };
          return { shown: true, under: m.getBoundingClientRect().top >= b.bottom, rows: document.querySelectorAll('#overrides .ca-row').length };
        }, LINE);
        await page.close();
      } finally { c.close(); }
    }
    await browser.close();
    assert.ok(seen.some.rows > 0, `${JSON.stringify(seen)}`);
    assert.deepEqual({ none: seen.none.shown && seen.none.under, some: seen.some.shown }, { none: true, some: false }, JSON.stringify(seen));
  });
}
