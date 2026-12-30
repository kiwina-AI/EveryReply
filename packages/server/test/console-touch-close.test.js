// On a touch screen one tap closes the Try drawer: its close control is at
// least 44 px square, no control waits for a double tap to zoom, and the
// drawer itself never scrolls under the finger (its body scrolls instead).
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';

browserTest('one tap on the close control closes the Try drawer on a telephone', { timeout: 120000 }, async () => {
  const c = await startFixtureConsole({});
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(`${c.base}/#site`);
    await page.waitForSelector('#content', { timeout: 20000 });
    await page.tap('#tryit');
    await page.waitForFunction(() => document.getElementById('trydlg')?.open, null, { timeout: 5000 });
    const r = await page.evaluate(() => {
      const dlg = document.getElementById('trydlg');
      const x = document.getElementById('tryclose').getBoundingClientRect();
      const lazy = [...document.querySelectorAll('button, input, select')].filter((el) => getComputedStyle(el).touchAction !== 'manipulation').map((el) => el.id || el.tagName.toLowerCase());
      return { w: x.width, h: x.height, overflow: getComputedStyle(dlg).overflowY, lazy: lazy.slice(0, 5) };
    });
    assert.ok(r.w >= 44 && r.h >= 44, `the close control is ${r.w}x${r.h}`);
    assert.equal(r.overflow, 'hidden');
    assert.deepEqual(r.lazy, []);
    await page.tap('#tryclose');
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => document.getElementById('trydlg').open), false);
  } finally { await browser.close(); c.close(); }
});
