// No console screen is wider than a phone: every screen the sidebar opens, at
// every phone width from 320 to 430 px, keeps the document and every visible
// element inside the viewport, and every control laid invisibly over another
// is clipped by its holder.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';
import { SCREENS } from '../ui/console/lib/landing.js';

const WIDTHS = [320, 344, 360, 375, 390, 414, 430];

browserTest('no console screen is wider than a phone', { timeout: 600000 }, async () => {
  const c = await startFixtureConsole({});
  const browser = await launchChromium();
  try {
    const bad = [];
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 780 } });
      for (const screen of SCREENS) {
        await page.goto(`${c.base}/#${screen}`);
        await page.waitForSelector('#content', { timeout: 20000 }).catch(() => {});
        await page.waitForTimeout(600);
        const r = await page.evaluate(() => {
          const vw = document.documentElement.clientWidth;
          const over = [];
          for (const el of document.querySelectorAll('body *')) {
            const s = getComputedStyle(el);
            if (s.display === 'none' || s.visibility === 'hidden' || s.position === 'fixed') continue;
            let clipped = false;
            for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
              const ps = getComputedStyle(p);
              if (ps.overflowX !== 'visible' || ps.display === 'none') { clipped = true; break; }
            }
            if (clipped) continue;
            const b = el.getBoundingClientRect();
            if (b.width && b.height && b.right > vw + 0.5) over.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.classList[0] ? '.' + el.classList[0] : ''} ${Math.round(b.right - vw)}px`);
          }
          // A native control laid invisibly over another keeps its own platform
          // width on a phone; its holder must clip it.
          for (const el of document.querySelectorAll('body *')) {
            const s = getComputedStyle(el);
            if (s.display === 'none' || s.position !== 'absolute' || Number(s.opacity) !== 0) continue;
            const holder = el.offsetParent;
            if (holder && getComputedStyle(holder).overflowX === 'visible') over.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} is not clipped by its holder`);
          }
          return { doc: document.documentElement.scrollWidth - vw, over: over.slice(0, 4) };
        });
        if (r.doc > 0 || r.over.length) bad.push(`${screen} at ${width}px: ${r.doc}px too wide; ${r.over.join(', ')}`);
      }
      await page.close();
    }
    assert.deepEqual(bad, []);
  } finally { await browser.close(); c.close(); }
});

test('no repeating grid column asks for more than the width it is given', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = new URL('../ui/console/css/', import.meta.url);
  const bad = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.css'))) {
    for (const m of readFileSync(new URL(f, dir), 'utf8').matchAll(/repeat\(auto-(?:fit|fill),\s*minmax\(\s*(min\([^)]*\)|[^,]+),/g)) {
      if (!/^min\(.*100%\)$/.test(m[1].trim())) bad.push(`${f}: ${m[0]}`);
    }
  }
  assert.deepEqual(bad, []);
});
