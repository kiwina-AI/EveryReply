// Accent, position and icon clicks are saved one at a time, each for the site it was made on:
// a switch to another site while a save is in flight loses none of the clicks queued behind it.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';
const SITE_ID = 'bed-tenant-shop';

const OTHER = 'bed-tenant-other';

browserTest('clicks queued behind a save reach the site they were made on after another site is opened', { timeout: 120000 }, async () => {
  const posted = [];
  const c = await startFixtureConsole({}, (base) => ({
    'GET /api/tenants': () => { const t = base['GET /api/tenants']().tenants; return { tenants: [...t, { ...t[0], id: OTHER, name: 'Other' }] }; },
    [`POST /api/tenants/${SITE_ID}/appearance`]: async (body) => {
      posted.push(body);
      await new Promise((r) => setTimeout(r, 500));
      return { accent: body.accent, position: body.position, icon: body.icon };
    },
  }));
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(`${c.base}/#appearance`);
    await page.waitForSelector('#swatches button[data-accent]:not([disabled])', { timeout: 20000 });
    const hexes = await page.$$eval('#swatches button[data-accent][aria-pressed="false"]', (b) => b.map((x) => x.dataset.accent));
    const pos = await page.$eval('#poschoice button[aria-pressed="false"]', (b) => b.dataset.pos);
    await page.click(`#swatches button[data-accent="${hexes[0]}"]`);
    await page.click(`#poschoice button[data-pos="${pos}"]`);
    // The console's own module instance, at the versioned address it was loaded from.
    await page.evaluate(async (id) => {
      const main = performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.endsWith('/ui/console/main.js'));
      (await import(main.replace(/main\.js$/, 'lib/site.js'))).setCurrent(id);
    }, OTHER);
    await page.waitForTimeout(2000);
    assert.equal(posted.length, 2, JSON.stringify(posted));
    assert.equal(posted[1].accent, hexes[0]);
    assert.equal(posted[1].position, pos);
  } finally {
    await browser.close();
    c.close();
  }
});
