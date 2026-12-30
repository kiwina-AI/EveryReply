// What the console scrolls into view lands below the sticky top bar, whole.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';

browserTest('after a save that leaves a restart pending, the notice\'s first line is below the top bar', { timeout: 120000 }, async () => {
  let saved = false;
  const c = await startFixtureConsole({}, (base) => ({
    'GET /api/llm/config': () => ({ ...base['GET /api/llm/config'](), pending: saved }),
    'POST /api/llm/config': () => { saved = true; return { ...base['GET /api/llm/config'](), pending: true }; },
  }));
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 700 } });
    await page.goto(`${c.base}/#provider`);
    await page.waitForSelector('#lp-form');
    await page.locator('#lp-form input:not([type=password]):not([disabled])').first().fill('changed-model');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.click('#lp-save');
    await page.waitForSelector('#lp-restart');
    await page.waitForTimeout(900);
    const r = await page.evaluate(() => ({ notice: document.getElementById('lp-restart').getBoundingClientRect().top,
      bar: document.querySelector('header').getBoundingClientRect().bottom }));
    assert.ok(r.notice >= r.bar, JSON.stringify(r));
  } finally { await browser.close(); c.close(); }
});
