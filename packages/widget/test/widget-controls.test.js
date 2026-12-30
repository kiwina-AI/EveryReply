// The widget's own controls follow its state: the bubble appears however the
// snippet was pasted, the waiting mark moves while an answer is awaited unless
// the visitor asked for no motion, and a request that never answers gives the
// composer back. The subjects are the widget as it is served.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserTest } from '@everyreply/core/test/helpers/browser.js';
import { launchChromium, routeAll, SHOP, openChat, chat, API, TENANT, siteConfig } from './helpers/harness.js';
import { loadWidgetSource, widgetScript, frameDocument, widgetConfig } from '../src/index.js';
import { REQUEST_TIMEOUT_MS } from '../src/browser/net.js';

test('the widget gives a request its own deadline', () => {
  assert.equal(Number.isInteger(REQUEST_TIMEOUT_MS) && REQUEST_TIMEOUT_MS > 0, true, String(REQUEST_TIMEOUT_MS));
});

// The snippet in the page head, as the product writes it and as a visitor may
// paste it without the asynchronous attribute, which runs it before the body.
for (const [what, embed] of [
  ['as the product writes it', `<script src="${API}/widget.js?tenant=${TENANT}" async></script>`],
  ['without the asynchronous attribute', `<script src="${API}/widget.js?tenant=${TENANT}"></script>`],
]) {
  browserTest(`the bubble appears when the snippet sits in the page head ${what}`, { timeout: 120000 }, async () => {
    const browser = await launchChromium();
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await routeAll(context, { embedInHead: true, embed });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e).split('\n')[0]));
      await page.goto(SHOP);
      await page.locator('button.bubble').waitFor({ timeout: 20000 });
      assert.deepEqual(errors, [], 'the page threw while the widget started');
      await openChat(page);
      await chat(page).locator('.panel').waitFor();
    } finally { await browser.close(); }
  });
}

for (const motion of ['no-preference', 'reduce']) {
  browserTest(`the waiting mark ${motion === 'reduce' ? 'stands still when the visitor asked for no motion' : 'moves while an answer is awaited'}`, { timeout: 120000 }, async () => {
    const browser = await launchChromium();
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: motion });
      let release = () => {};
      const held = new Promise((r) => { release = r; });
      await routeAll(context, { ask: async () => { await held; return { answer: 'Yes, we deliver.', sources: [], sig: 's', suggestions: [] }; } });
      const page = await context.newPage();
      await page.goto(SHOP);
      await openChat(page);
      const f = chat(page);
      await f.locator('input.q').fill('Do you deliver on Sundays?');
      await f.locator('input.q').press('Enter');
      await f.locator('.dots').waitFor({ timeout: 10000 });
      const style = await f.locator('.dots').evaluate((el) => {
        const cs = getComputedStyle(el);
        return { name: cs.animationName, duration: cs.animationDuration, iterations: cs.animationIterationCount };
      });
      if (motion === 'reduce') assert.equal(style.name, 'none', `the mark moves although no motion was asked for: ${JSON.stringify(style)}`);
      else {
        assert.notEqual(style.name, 'none', `the waiting mark does not move: ${JSON.stringify(style)}`);
        assert.notEqual(style.duration, '0s', `the waiting mark moves for no time: ${JSON.stringify(style)}`);
        assert.equal(style.iterations, 'infinite', `the waiting mark moves ${style.iterations} times while an answer is awaited`);
      }
      release();
      await f.locator('button.send:not([disabled])').waitFor({ timeout: 15000 });
    } finally { await browser.close(); }
  });
}

browserTest('a request that never answers gives the composer back', { timeout: 150000 }, async () => {
  // The widget's own deadline, shortened in the served script so the case does
  // not wait two minutes; the path under test is the deadline's.
  const source = await loadWidgetSource();
  const SHORT = 2000;
  const needle = `REQUEST_TIMEOUT_MS = ${REQUEST_TIMEOUT_MS}`;
  const hits = source.split(needle).length - 1;
  assert.equal(hits, 1, `the served script states its deadline ${hits} times`);
  const shortened = source.replace(needle, `REQUEST_TIMEOUT_MS = ${SHORT}`);
  const config = siteConfig();
  const browser = await launchChromium();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    let asks = 0;
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin + '/' === SHOP && url.pathname === '/') {
        const { readFileSync } = await import('node:fs');
        const html = readFileSync(new URL('./fixtures/shop.html', import.meta.url), 'utf8')
          .replace('<!--WIDGET-->', `<script src="${API}/widget.js?tenant=${TENANT}" async></script>`);
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
      }
      if (url.origin !== API) return route.fulfill({ status: 404, body: '' });
      if (url.pathname === '/widget.js') {
        const r = widgetScript('ok', config, shortened);
        return route.fulfill({ status: 200, headers: r.headers, body: r.body });
      }
      if (url.pathname === '/widget/frame') {
        const r = frameDocument(Object.fromEntries(url.searchParams));
        return route.fulfill({ status: 200, headers: r.headers, body: r.body });
      }
      const cors = { 'access-control-allow-origin': '*' };
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' } });
      }
      if (url.pathname.endsWith('/pass')) return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: '{"required":false}' });
      // The question is taken and never answered, as a half-open connection does.
      if (url.pathname.endsWith('/ask')) { asks += 1; return new Promise(() => {}); }
      return route.fulfill({ status: 404, headers: cors, contentType: 'application/json', body: '{"error":"Not found"}' });
    });
    const page = await context.newPage();
    await page.goto(SHOP);
    await openChat(page);
    const f = chat(page);
    await f.locator('input.q').fill('Do you deliver on Sundays?');
    await f.locator('input.q').press('Enter');
    await f.locator('button.send[disabled]').waitFor({ timeout: 10000 });
    await f.locator('button.send:not([disabled])').waitFor({ timeout: SHORT + 20000 });
    assert.equal(asks, 1, `the question was sent ${asks} times`);
    const said = await f.locator('.msg').last().innerText();
    assert.ok(said.trim().length > 0, 'the visitor was told nothing when the question went unanswered');
  } finally { await browser.close(); }
});
