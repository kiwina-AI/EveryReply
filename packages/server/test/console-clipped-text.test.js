// No console screen hides part of a line of text: at every reference width and
// at the tablet widths between them, every visible line of text fits inside the
// box that clips it, unless that box ends the line with an ellipsis. A line that cannot wrap is
// measured with a margin for the wider monospace and system fonts of WebKit.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';
import { SCREENS } from '../ui/console/lib/landing.js';

const WIDTHS = [320, 390, 744, 768, 820, 834, 1024, 1180, 1280, 1366, 1920];
const SLACK = 1.04;

browserTest('no console screen hides part of a line of text', { timeout: 900000 }, async () => {
  const c = await startFixtureConsole({});
  const browser = await launchChromium();
  try {
    const bad = [];
    let lines = 0;
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      for (const screen of SCREENS) {
        await page.goto(`${c.base}/#${screen}`);
        await page.waitForSelector('#content', { timeout: 20000 }).catch(() => {});
        await page.waitForTimeout(600);
        const r = await page.evaluate((slack) => {
          const out = [];
          let seen = 0;
          const walker = document.createTreeWalker(document.getElementById('content') || document.body, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (!n.textContent.trim()) continue;
            const host = n.parentElement;
            if (!host || host.closest('svg, script, style, [hidden], dialog:not([open])')) continue;
            const hs = getComputedStyle(host);
            if (hs.display === 'none' || hs.visibility === 'hidden') continue;
            // A line that cannot wrap is measured with the margin; a line that wraps already ends where its box does.
            const k = /^(nowrap|pre)$/.test(hs.whiteSpace) ? slack : 1;
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const line of range.getClientRects()) {
              if (!line.width || !line.height) continue;
              seen += 1;
              for (let p = host; p && p !== document.body; p = p.parentElement) {
                const ps = getComputedStyle(p);
                if (ps.display === 'none') break;
                if (ps.overflowX !== 'hidden' && ps.overflowX !== 'clip') continue;
                if (getComputedStyle(host).textOverflow === 'ellipsis' || ps.textOverflow === 'ellipsis' || (ps.webkitLineClamp && ps.webkitLineClamp !== 'none')) break;
                const b = p.getBoundingClientRect();
                if (!b.width) break;
                const inner = { left: b.left + p.clientLeft, right: b.left + p.clientLeft + p.clientWidth };
                const rtl = getComputedStyle(host).direction === 'rtl';
                const far = rtl ? line.right - line.width * k : line.left + line.width * k;
                if (rtl ? far < inner.left - 0.5 : far > inner.right + 0.5) {
                  out.push(`${JSON.stringify(n.textContent.trim().slice(0, 40))} in ${p.tagName.toLowerCase()}${p.id ? '#' + p.id : ''}${p.classList[0] ? '.' + p.classList[0] : ''} by ${Math.round(rtl ? inner.left - far : far - inner.right)}px`);
                }
                break;
              }
            }
          }
          return { out: out.slice(0, 4), seen };
        }, SLACK);
        lines += r.seen;
        if (r.out.length) bad.push(`${screen} at ${width}px: ${r.out.join('; ')}`);
      }
      await page.close();
    }
    assert.ok(lines > 1000, `${lines} lines measured`);
    assert.deepEqual(bad, []);
  } finally { await browser.close(); c.close(); }
});
