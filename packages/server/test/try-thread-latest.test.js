// The Try drawer's thread shows its newest turn: after each answer the body
// is scrolled to its end, never left where the first question stood.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';

browserTest('the Try drawer shows the newest answer on a telephone', { timeout: 120000 }, async () => {
  const c = await startFixtureConsole({});
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true });
    await page.goto(`${c.base}/#site`);
    await page.waitForSelector('#content', { timeout: 20000 });
    await page.tap('#tryit');
    await page.waitForFunction(() => document.getElementById('trydlg')?.open, null, { timeout: 5000 });
    for (let i = 1; i <= 5; i += 1) {
      await page.fill('#q', 'What does delivery cost?');
      await page.tap('#ask');
      await page.waitForFunction((n) => document.querySelectorAll('#trydlg .tmeta').length === n, i, { timeout: 15000 });
      await page.waitForTimeout(150);
      const r = await page.evaluate(() => {
        const body = document.querySelector('#trydlg .dbody');
        const last = [...document.querySelectorAll('#trydlg .tmeta')].pop().getBoundingClientRect();
        const box = body.getBoundingClientRect();
        return { reach: body.scrollHeight - body.clientHeight, at: body.scrollTop, last: Math.round(last.bottom), bottom: Math.round(box.bottom) };
      });
      assert.ok(r.at >= r.reach - 2, `after answer ${i} the thread scrolls to ${r.reach} and sits at ${r.at}`);
      assert.ok(r.last <= r.bottom, `after answer ${i} the newest answer ends at ${r.last}, below the thread's end at ${r.bottom}`);
    }
  } finally { await browser.close(); c.close(); }
});
