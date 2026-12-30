// On a phone the preview opens at its left edge: the document is never wider
// than the screen and every control of the toolbar is inside it.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { previewShell } from '../src/pages/preview-shell.js';

const WIDTHS = [320, 360, 375, 390, 414, 430];

browserTest('the preview is never wider than a phone and keeps its whole toolbar in view', { timeout: 120000 }, async () => {
  const shell = await previewShell({ siteId: 's1', ticket: 'tk' });
  const server = createServer((req, res) => {
    if (req.url === '/') { res.writeHead(200, { ...shell.headers, 'Content-Type': 'text/html; charset=utf-8' }).end(shell.body); return; }
    res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><p>site</p>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await launchChromium();
  try {
    const bad = [];
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 760 }, isMobile: true, hasTouch: true });
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForTimeout(400);
      const r = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const out = [];
        if (document.documentElement.scrollWidth > vw) out.push(`the document is ${document.documentElement.scrollWidth - vw}px too wide`);
        if (window.scrollX !== 0) out.push(`opened scrolled ${window.scrollX}px sideways`);
        for (const el of document.querySelectorAll('header button, header input, header .tag, header a.tab:not([hidden])')) {
          const b = el.getBoundingClientRect();
          if (b.left < 0 || b.right > vw + 0.5) out.push(`${el.id || el.dataset.kind || el.className} runs from ${Math.round(b.left)} to ${Math.round(b.right)}`);
        }
        return out;
      });
      for (const o of r) bad.push(`${width}px: ${o}`);
      await page.close();
    }
    assert.deepEqual(bad, []);
  } finally { await browser.close(); server.close(); }
});

// Safari on a telephone widens a frame to its document unless the frame's own
// width is 1px with a minimum of its holder's width; every frame rule says so.
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';

test('every frame is held to its holder\'s width on a telephone', () => {
  const css = new URL('../ui/console/css/', import.meta.url);
  const sheets = readdirSync(css).filter((f) => f.endsWith('.css')).map((f) => [f, readFileSync(new URL(f, css), 'utf8')]);
  sheets.push(['preview-shell.js', readFileSync(new URL('../src/pages/preview-shell.js', import.meta.url), 'utf8')]);
  const ids = ['#demo-frame', '#prevframe', '#frame iframe'];
  const bad = [];
  for (const id of ids) {
    const rule = sheets.map(([f, s]) => [f, s.match(new RegExp(`(?:^|[}\\n])${id.replace(/[#]/g, '\\#')}\\{([^}]*)\\}`))]).find(([, m]) => m);
    if (!rule) { bad.push(`${id}: no rule`); continue; }
    if (!/(^|;)width:1px;min-width:100%(;|$)/.test(rule[1][1])) bad.push(`${id} in ${rule[0]}: ${rule[1][1]}`);
  }
  assert.deepEqual(bad, []);
  const shell = sheets.at(-1)[1];
  assert.match(shell, /body\{margin:0;overflow:hidden;/, 'the shell document never scrolls sideways');
});
