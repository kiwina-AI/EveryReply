// The Knowledge base's file chooser carries the screen's action weight, and the
// Upload control waits for a chosen file: an operator never taps a live-looking
// Upload that has nothing to send.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';

browserTest('the Knowledge base offers the file chooser first and Upload once a file is chosen', { timeout: 120000 }, async () => {
  const c = await startFixtureConsole({});
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(`${c.base}/#knowledge`);
    await page.waitForSelector('#docup', { timeout: 20000 });
    await page.waitForFunction(() => document.querySelector('#docs tr'));
    const look = () => page.evaluate(() => {
      const chooser = getComputedStyle(document.getElementById('docfile'), '::file-selector-button');
      const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
      const probe = document.createElement('i'); probe.style.color = accent; document.body.append(probe);
      const accentRgb = getComputedStyle(probe).color; probe.remove();
      return { chooser: chooser.backgroundColor, accent: accentRgb, upload: document.getElementById('docup').disabled };
    });
    const before = await look();
    assert.equal(before.chooser, before.accent, 'the file chooser carries the accent');
    assert.equal(before.upload, true, 'Upload waits for a chosen file');
    await page.setInputFiles('#docfile', { name: 'care-guide.txt', mimeType: 'text/plain', buffer: Buffer.from('Care guide') });
    assert.equal((await look()).upload, false, 'Upload is live once a file is chosen');
  } finally { await browser.close(); c.close(); }
});
