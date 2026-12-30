// While the Curated answers list is read, the screen says the list is loading
// in the place the list takes; the line is gone once the list is drawn.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';

const LINE = JSON.parse(readFileSync(new URL('../../core/strings.json', import.meta.url), 'utf8'))['console.common.loading'];
const slow = (base) => Object.fromEntries(Object.entries(base).filter(([k]) => /^GET .*\/overrides$/.test(k))
  .map(([k, f]) => [k, () => new Promise((r) => setTimeout(() => r(f()), 2500))]));

for (const width of [1280, 390]) {
  browserTest(`the Curated answers screen says the list is loading while it is read, at ${width} px`, { timeout: 120000 }, async () => {
    assert.ok(LINE, 'the string table holds no loading line');
    const browser = await launchChromium();
    const c = await startFixtureConsole({}, slow);
    try {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.goto(`${c.base}/#answers`);
      await page.waitForSelector('#suggest', { timeout: 20000 });
      const look = () => page.evaluate((line) => {
        const el = document.getElementById('ca-loading');
        const r = el?.getBoundingClientRect();
        return { loading: !!el && el.textContent.includes(line) && r.width > 0 && r.height > 0, rows: document.querySelectorAll('#overrides .ca-row').length };
      }, LINE);
      const during = await look();
      await page.waitForSelector('#overrides .ca-row', { timeout: 20000 });
      const after = await look();
      assert.deepEqual({ during, after: after.loading }, { during: { loading: true, rows: 0 }, after: false });
    } finally { c.close(); await browser.close(); }
  });
}
