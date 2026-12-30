// The phone navigation drawer is the modal window it is announced as: opening
// moves the focus inside and holds the page still; Tab and Shift+Tab wrap
// inside; Escape, the close control, the scrim, a navigation and leaving the
// drawer width each close it, give the page back and return the focus to the
// control that opened it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';

const read = (page) => page.evaluate(() => {
  const nav = document.getElementById('sidebar');
  const a = document.activeElement;
  return { open: nav.classList.contains('open'), modal: nav.getAttribute('aria-modal'), role: nav.getAttribute('role'),
    inside: nav.contains(a), on: a?.id || a?.tagName, scroll: getComputedStyle(document.body).overflowY, scrim: !!document.getElementById('scrim') };
});

browserTest('the phone navigation drawer is a modal window', { timeout: 120000 }, async () => {
  const c = await startFixtureConsole({});
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 780 } });
    await page.goto(`${c.base}/#overview`);
    await page.waitForSelector('#navtoggle', { timeout: 20000 });
    const bad = [];
    const open = async () => { await page.focus('#navtoggle'); await page.keyboard.press('Enter'); await page.waitForTimeout(400); };
    const closed = async (how) => {
      await page.waitForTimeout(400);
      const r = await read(page);
      if (r.open || r.modal || r.role || r.scrim) bad.push(`${how}: the drawer stays ${JSON.stringify(r)}`);
      if (r.on !== 'navtoggle') bad.push(`${how}: the focus is on ${r.on}`);
      if (r.scroll === 'hidden') bad.push(`${how}: the page stays held`);
    };

    await open();
    let r = await read(page);
    assert.ok(r.open && r.modal === 'true' && r.role === 'dialog', `${JSON.stringify(r)}`);
    if (!r.inside) bad.push(`open: the focus is on ${r.on}`);
    if (r.scroll !== 'hidden') bad.push('open: the page behind still scrolls');
    const count = await page.evaluate(() => [...document.querySelectorAll('#sidebar button, #sidebar a[href]')].filter((e) => e.getClientRects().length).length);
    for (let i = 0; i < count + 2; i++) await page.keyboard.press('Tab');
    if (!(await read(page)).inside) bad.push('Tab: the focus leaves the drawer');
    for (let i = 0; i < count + 2; i++) await page.keyboard.press('Shift+Tab');
    if (!(await read(page)).inside) bad.push('Shift+Tab: the focus leaves the drawer');

    await page.keyboard.press('Escape');
    await closed('Escape');
    await open();
    await page.click('#navclose');
    await closed('the close control');
    await open();
    await page.mouse.click(385, 400);
    await closed('the scrim');
    await open();
    await page.click('#sidebar [data-screen="pages"]');
    await closed('a navigation');
    await open();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForTimeout(400);
    r = await read(page);
    if (r.open || r.scroll === 'hidden') bad.push(`leaving the drawer width: ${JSON.stringify(r)}`);
    assert.deepEqual(bad, []);
  } finally { await browser.close(); c.close(); }
});

test('every window the console announces as modal is a native dialog or the drawer', () => {
  const root = new URL('../ui/console/', import.meta.url).pathname;
  const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : n.endsWith('.js') ? [p] : []; });
  const bad = [];
  let seen = 0;
  for (const f of walk(root)) {
    for (const m of readFileSync(f, 'utf8').matchAll(/<(\w+)[^<>]*aria-modal/g)) {
      seen += 1;
      if (m[1] !== 'dialog' && !(m[1] === 'nav' && /id="sidebar"/.test(m[0]))) bad.push(`${f.slice(root.length)}: <${m[1]}>`);
    }
  }
  assert.ok(seen >= 1, 'no modal window found');
  assert.deepEqual(bad, []);
});
