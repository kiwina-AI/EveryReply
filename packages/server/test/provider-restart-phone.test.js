// On a telephone the restart notice of the AI provider screen gives its words
// the width of the card: the Restart control takes a line of its own beneath
// them, and no provider name breaks inside a word.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';

const WIDTHS = [320, 375, 390, 430];

browserTest('on a telephone the restart notice keeps its words the width of the card', { timeout: 120000 }, async () => {
  const c = await startFixtureConsole({}, (base) => ({
    'GET /api/llm/config': () => ({ ...base['GET /api/llm/config'](), pending: true, restartable: true,
      running: { provider: 'anthropic', model: 'claude-sonnet-long-model-name' } }),
  }));
  const browser = await launchChromium();
  try {
    const bad = [];
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true });
      await page.goto(`${c.base}/#provider`);
      await page.waitForSelector('#lp-restartbtn', { timeout: 20000 });
      const r = await page.evaluate(() => {
        const box = (e) => e.getBoundingClientRect();
        const card = box(document.getElementById('lp-restart'));
        const copy = box(document.querySelector('#lp-restart .lprcopy'));
        const btn = box(document.getElementById('lp-restartbtn'));
        const names = [...document.querySelectorAll('.lprmeta b')].map((b) => {
          const range = document.createRange();
          range.selectNodeContents(b);
          const lines = new Set([...range.getClientRects()].map((x) => Math.round(x.top)));
          // A name that wraps between its own words is allowed; one cut inside a word is not.
          const words = b.textContent.split(/\s+/).filter(Boolean);
          return { text: b.textContent, lines: lines.size, words: words.length };
        });
        return { card: card.width, copy: copy.width, below: btn.top >= copy.bottom - 1, names };
      });
      if (r.copy < r.card * 0.7) bad.push(`${width}px: the words take ${Math.round(r.copy)}px of a ${Math.round(r.card)}px notice`);
      if (!r.below) bad.push(`${width}px: the Restart control sits beside the words`);
      for (const n of r.names) if (n.lines > n.words) bad.push(`${width}px: "${n.text}" breaks inside a word`);
      await page.close();
    }
    assert.deepEqual(bad, []);
  } finally { await browser.close(); c.close(); }
});
