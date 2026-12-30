// Every action on the Overview's attention list arrives at the screen it names,
// and an unanswered visitor question arrives as a new curated answer to that
// question: in view, with nothing taking the focus. The subjects are every row
// the Overview shows, at a desktop width and a phone width.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';

const WIDTHS = [{ what: 'desktop', width: 1280, height: 900, touch: false }, { what: 'phone', width: 390, height: 780, touch: true }];

for (const { what, width, height, touch } of WIDTHS) {
  browserTest(`every attention action on a ${what} arrives where it says, carrying its question`, { timeout: 180000 }, async () => {
    const c = await startFixtureConsole({});
    const browser = await launchChromium();
    try {
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
      await page.goto(`${c.base}/#overview`);
      await page.waitForSelector('#attention .todo', { timeout: 20000 });
      const rows = await page.$$eval('#attention .todo', (els) => els.map((r) => ({
        title: r.querySelector('.atitle')?.textContent.trim() ?? '', go: !!r.querySelector('.aacts button.go'),
        kind: [...r.querySelectorAll('.aico [data-icon], .aico svg')].map((x) => x.getAttribute('data-icon') || '').join(''),
      })));
      const unanswered = rows.filter((r) => r.go && r.title === 'Do you offer gift wrapping?');
      assert.equal(unanswered.length, 1, `${JSON.stringify(rows)}`);
      const failed = [];
      for (let i = 0; i < rows.length; i++) {
        if (!rows[i].go) continue;
        await page.goto(`${c.base}/#overview`);
        await page.waitForSelector('#attention .todo', { timeout: 20000 });
        await page.locator('#attention .todo').nth(i).locator('.aacts button.go').click();
        await page.waitForTimeout(900);
        const screen = await page.evaluate(() => location.hash.slice(1));
        if (screen === 'overview') { failed.push(`${rows[i].title}: stayed on the Overview`); continue; }
        if (rows[i] !== unanswered[0]) {
          if (await page.$('#oq')) failed.push(`${rows[i].title}: opened an editor it was not asked for`);
          continue;
        }
        const st = await page.evaluate(() => {
          const f = document.querySelector('#oq');
          if (!f) return null;
          const r = f.getBoundingClientRect();
          return { screen: location.hash.slice(1), value: f.value, focused: document.activeElement === f || document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA',
            inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && r.height > 0 };
        });
        if (!st) { failed.push(`${rows[i].title}: no editor on ${screen}`); continue; }
        if (st.screen !== 'answers') failed.push(`${rows[i].title}: arrived at ${st.screen}`);
        if (st.value !== rows[i].title) failed.push(`${rows[i].title}: the editor holds ${JSON.stringify(st.value)}`);
        if (st.focused) failed.push(`${rows[i].title}: a field takes the focus on arrival`);
        if (!st.inView) failed.push(`${rows[i].title}: the question is outside the viewport`);
      }
      // Arriving by the menu afterwards opens no editor: the question was handed once.
      const fresh = await browser.newPage({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
      await fresh.goto(`${c.base}/#overview`);
      await fresh.waitForSelector('#attention .todo', { timeout: 20000 });
      await fresh.evaluate(() => { location.hash = 'answers'; });
      await fresh.waitForTimeout(900);
      if (await fresh.$('#oq')) failed.push('the Curated answers screen opened an editor with nothing handed to it');
      assert.deepEqual(failed, []);
    } finally { await browser.close(); c.close(); }
  });
}
