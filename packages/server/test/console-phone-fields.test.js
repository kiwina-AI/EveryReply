// On a phone a typed-in text field reaches the right edge of its card unless
// something sits beside it on its line: a narrow box in a wide card is what the
// Account screen's password fields were.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';
import { SCREENS } from '../ui/console/lib/landing.js';

const WIDTHS = [320, 390, 430];

browserTest('on a phone every text field alone on its line reaches the edge of its card', { timeout: 600000 }, async () => {
  const c = await startFixtureConsole();
  const browser = await launchChromium();
  try {
    const bad = [];
    let fields = 0;
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 780 } });
      for (const screen of SCREENS) {
        await page.goto(`${c.base}/#${screen}`);
        await page.waitForSelector('#content', { timeout: 20000 }).catch(() => {});
        await page.waitForTimeout(600);
        const r = await page.evaluate(() => {
          const out = [];
          let n = 0;
          const TEXT = ['text', 'password', 'url', 'email', 'search'];
          // A field for a short code (a colour's seven characters) keeps the width of what it holds.
          const typed = (el) => el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && TEXT.includes(el.type) && !(el.maxLength > 0 && el.maxLength <= 10));
          for (const el of document.querySelectorAll('#content input, #content textarea')) {
            if (!typed(el)) continue;
            const f = el.getBoundingClientRect();
            if (!f.width || !f.height) continue;
            // A field drawn inside its own styled box is measured by that box.
            const box = el.closest('.ca-search') || el;
            const b = box.getBoundingClientRect();
            const card = box.closest('.card, section');
            if (!card) continue;
            const cs = getComputedStyle(card);
            const c = card.getBoundingClientRect();
            const right = c.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
            const beside = [...card.querySelectorAll('*')].some((o) => {
              if (o === box || o.contains(box) || box.contains(o)) return false;
              const r = o.getBoundingClientRect();
              return r.width > 0 && r.height > 0 && r.left >= b.right - 1 && r.top < b.bottom - 2 && r.bottom > b.top + 2;
            });
            if (beside) continue;
            n += 1;
            if (right - b.right > 8) out.push(`#${el.id || el.name || el.tagName} ends ${Math.round(right - b.right)}px short of its card`);
          }
          return { out, n };
        });
        fields += r.n;
        for (const o of r.out) bad.push(`${width}px ${screen}: ${o}`);
      }
      await page.close();
    }
    assert.ok(fields > 20, `only ${fields} fields were measured`);
    assert.deepEqual(bad, []);
  } finally {
    await browser.close();
    await c.close();
  }
});
