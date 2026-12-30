// On a telephone the Live preview of the Appearance screen takes at most a
// third of the window, and still shows the panel and the bubble.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';

const SIZES = [[360, 640], [375, 667], [390, 844], [430, 932]];

browserTest('the Live preview dock takes at most a third of a telephone window', { timeout: 120000 }, async () => {
  const c = await startFixtureConsole({});
  const browser = await launchChromium();
  try {
    const bad = [];
    for (const [width, height] of SIZES) {
      const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
      await page.goto(`${c.base}/#appearance`);
      await page.waitForSelector('#accenthex', { timeout: 20000 });
      await page.waitForTimeout(400);
      const r = await page.evaluate(() => {
        const box = (s) => document.querySelector(s)?.getBoundingClientRect();
        return { dock: box('.apside')?.height ?? 0, panel: box('.pvpanel')?.height ?? 0, bubble: box('.pvbubble')?.height ?? 0 };
      });
      if (!r.panel || !r.bubble) bad.push(`${width}x${height}: the preview lost its panel or bubble`);
      if (r.dock > height / 3) bad.push(`${width}x${height}: the dock is ${Math.round(r.dock)}px`);
      await page.close();
    }
    assert.deepEqual(bad, []);
  } finally { await browser.close(); c.close(); }
});

// The two positions mirror each other: the panel is as wide on the left as on the
// right and the bubble never lies over it.
browserTest('the Live preview is the same with the bubble on the left and on the right', { timeout: 120000 }, async () => {
  const c = await startFixtureConsole({});
  const browser = await launchChromium();
  try {
    const bad = [];
    for (const [width, height] of SIZES) {
      const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
      await page.goto(`${c.base}/#appearance`);
      await page.waitForSelector('#appearprev', { timeout: 20000 });
      const seen = {};
      for (const side of ['right', 'left']) {
        seen[side] = await page.evaluate((side) => {
          const prev = document.getElementById('appearprev');
          prev.classList.remove('left', 'right');
          prev.classList.add(side);
          const p = document.querySelector('.pvpanel').getBoundingClientRect();
          const b = document.getElementById('pvbubble').getBoundingClientRect();
          return { panel: Math.round(p.width), overlap: Math.max(0, Math.min(p.right, b.right) - Math.max(p.left, b.left)) };
        }, side);
        if (seen[side].overlap > 0) bad.push(`${width}px ${side}: the bubble lies ${seen[side].overlap}px over the panel`);
      }
      if (seen.left.panel !== seen.right.panel) bad.push(`${width}px: the panel is ${seen.right.panel}px on the right and ${seen.left.panel}px on the left`);
      await page.close();
    }
    assert.deepEqual(bad, []);
  } finally { await browser.close(); c.close(); }
});
