// On the Appearance screen a click or a tap on the swatch of the current
// custom colour opens the colour picker, as a click on the colour box does.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';

browserTest('the custom colour swatch opens the colour picker by click and by tap', { timeout: 120000 }, async () => {
  const c = await startFixtureConsole({});
  const browser = await launchChromium();
  try {
    for (const touch of [false, true]) {
      const page = await browser.newPage({ viewport: { width: touch ? 390 : 1280, height: 844 }, isMobile: touch, hasTouch: touch });
      await page.goto(`${c.base}/#appearance`);
      await page.waitForSelector('#accenthex:not([disabled])', { timeout: 20000 });
      const swatch = page.locator('.clr-field > button');
      await swatch.scrollIntoViewIfNeeded();
      if (touch) await swatch.tap(); else await swatch.click();
      await page.waitForTimeout(300);
      const open = await page.evaluate(() => document.getElementById('clr-picker')?.classList.contains('clr-open') ?? false);
      assert.equal(open, true, `the picker stays closed after a ${touch ? 'tap' : 'click'} on the swatch`);
      await page.close();
    }
  } finally { await browser.close(); c.close(); }
});
