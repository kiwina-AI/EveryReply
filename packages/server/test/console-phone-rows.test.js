// On a phone a tag is as wide as its word, and each day of the opening hours
// keeps its opening time, its dash and its closing time on one line.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';
import { SCREENS } from '../ui/console/lib/landing.js';

const WIDTHS = [320, 360, 390, 430];
const SSO = { public_url: 'https://assistant.example.com', enabled: true, providers: [{ id: 'google', configured: true }], linked: { provider: 'google' }, has_password: true };

browserTest('on a phone every tag hugs its word and every day row stays on one line', { timeout: 600000 }, async () => {
  const c = await startFixtureConsole({}, { 'GET /api/sso/status': () => SSO });
  const browser = await launchChromium();
  try {
    const bad = [];
    let tags = 0;
    let days = 0;
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 780 } });
      for (const screen of SCREENS) {
        await page.goto(`${c.base}/#${screen}`);
        await page.waitForSelector('#content', { timeout: 20000 }).catch(() => {});
        await page.waitForTimeout(600);
        const r = await page.evaluate(() => {
          const out = [];
          let tagCount = 0;
          let dayCount = 0;
          for (const el of document.querySelectorAll('#content .pill')) {
            const b = el.getBoundingClientRect();
            if (!b.width) continue;
            tagCount += 1;
            const range = document.createRange();
            range.selectNodeContents(el);
            const text = range.getBoundingClientRect().width;
            if (b.width > text + 24) out.push(`a tag "${el.textContent.trim()}" is ${Math.round(b.width)}px for ${Math.round(text)}px of text`);
          }
          for (const tr of document.querySelectorAll('#hourstable tr')) {
            const cells = [...tr.querySelectorAll('select')].map((s) => s.getBoundingClientRect());
            if (cells.length < 2 || !cells[0].height) continue;
            dayCount += 1;
            if (Math.abs(cells[0].top - cells[1].top) > 2) out.push(`a day row wraps (${Math.round(cells[0].top)} vs ${Math.round(cells[1].top)})`);
          }
          return { out, tagCount, dayCount };
        });
        tags += r.tagCount;
        days += r.dayCount;
        for (const o of r.out) bad.push(`${screen} at ${width}px: ${o}`);
      }
      await page.close();
    }
    assert.ok(tags > 0 && days > 0, `${tags} tags and ${days} day rows were measured`);
    assert.deepEqual([...new Set(bad)].slice(0, 12), []);
  } finally { await browser.close(); c.close(); }
});
