// Every frame-message handler of the server's browser scripts, run in a real
// browser with a sandboxed sender. The shell answers "pa?" only as the top window
// and only for its previewed frame; the real widget renews its ticket through
// the shell when console and widget origins differ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { previewApp } from './helpers/preview-app.js';
import { widgetModule } from './helpers/preview-widget.js';
import * as auth from '../src/routes/auth.js';
import * as preview from '../src/routes/preview.js';
import * as widget from '../src/routes/widget.js';
import * as ask from '../src/routes/ask.js';
import { browserTest, launchChromium } from '../../core/test/helpers/browser.js';

const BROWSER_DIR = new URL('../src/browser/', import.meta.url);
const COVERED = new Set(['preview-shell.js']);

const LISTEN = "window.got=[];addEventListener('message',function(e){if(e.data&&e.data.er==='pa')window.got.push(e.data.pa);});";
const SANDBOXED = `<!doctype html><html><body><p>previewed</p><script>${LISTEN}</script>`
  + `<iframe srcdoc="<script>${LISTEN}</script>"></iframe></body></html>`;

test('every message handler under src/browser is driven by this file', () => {
  const handlers = readdirSync(BROWSER_DIR).filter((f) => /addEventListener\(\s*['"]message['"]/.test(readFileSync(new URL(f, BROWSER_DIR), 'utf8')));
  assert.ok(handlers.length > 0, 'no handler found');
  assert.deepEqual(handlers.filter((f) => !COVERED.has(f)), []);
});

async function bench(t) {
  const s = await previewApp({ extraModules: [widgetModule()] });
  await s.app.listen({ port: 0, host: '127.0.0.1' });
  const origin = `http://127.0.0.1:${s.app.server.address().port}`;
  const site = s.site;
  const browser = await launchChromium();
  const ctx = await browser.newContext();
  await ctx.addCookies([{ name: 'er_session', value: s.cookie().slice('er_session='.length), url: origin }]);
  await ctx.route(`${origin}/demo/${site}/site*`, (route) => route.fulfill({
    status: 200, body: SANDBOXED, headers: { 'content-type': 'text/html', 'content-security-policy': 'sandbox allow-scripts' },
  }));
  await ctx.route(`${origin}/outer`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: `<iframe id="shell" src="/demo/${site}" style="width:900px;height:700px"></iframe>` }));
  const page = await ctx.newPage();
  const asks = [];
  page.on('request', (r) => { if (r.url().includes('/ask-ticket')) asks.push(r); });
  t.after(async () => { await browser.close(); await s.close(); });
  return { s, site, origin, page, asks };
}

const waitFor = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); }
  return false;
};
const frameOf = (page, part) => page.frames().find((f) => f.url().includes(part));

browserTest('the shell in its own tab renews the ask ticket for its frame and a frame inside it', async (t) => {
  const { s, origin, page, asks, site } = await bench(t);
  await page.goto(`${origin}/demo/${site}`);
  await waitFor(() => frameOf(page, '/site?t=') && frameOf(page, 'about:srcdoc'));
  const previewed = frameOf(page, '/site?t=');
  const nested = frameOf(page, 'about:srcdoc');
  assert.equal(await previewed.evaluate(() => window.origin), 'null', 'the sender is sandboxed');
  const held = await s.ctx.previewTickets.mintAsk(site, { id: s.admin.id, epoch: 1 });
  await previewed.evaluate((pa) => window.top.postMessage({ er: 'pa?', pa }, '*'), held);
  assert.ok(await waitFor(() => previewed.evaluate(() => window.got.length === 1)), 'the previewed frame is answered');
  const fresh = await previewed.evaluate(() => window.got[0]);
  assert.ok(await s.ctx.previewTickets.verifyAsk(site, fresh));
  await nested.evaluate(() => window.top.postMessage({ er: 'pa?' }, '*'));
  assert.ok(await waitFor(() => nested.evaluate(() => window.got.length === 1)), 'a frame inside it is answered');
  assert.equal(asks.length, 2);
  for (const r of asks) assert.match(r.headers()['x-er-idle'] ?? '', /^\d+$/, 'every request reports X-ER-Idle');
});

browserTest('a window outside the preview frame, or a malformed message, is answered nothing and costs nothing', async (t) => {
  const { origin, page, asks, site } = await bench(t);
  await page.goto(`${origin}/demo/${site}`);
  await waitFor(() => frameOf(page, '/site?t='));
  const previewed = frameOf(page, '/site?t=');
  await page.evaluate(() => { const f = document.createElement('iframe'); f.id = 'stranger'; document.body.appendChild(f); });
  const stranger = page.frames().find((f) => f.parentFrame() === page.mainFrame() && !f.url().includes('/site?t='));
  await stranger.evaluate(() => window.top.postMessage({ er: 'pa?' }, '*'));
  await page.evaluate(() => window.postMessage({ er: 'pa?' }, '*'));
  for (const m of [null, 'pa?', 42, [], { pa: 'x' }, { er: 'pa' }, { er: 'PA?' }]) {
    await previewed.evaluate((x) => window.top.postMessage(x, '*'), m);
  }
  await page.waitForTimeout(600);
  assert.equal(asks.length, 0);
  assert.equal(await previewed.evaluate(() => window.got.length), 0);
});

browserTest('a shell framed by another page answers nobody', async (t) => {
  const { origin, page, asks, site } = await bench(t);
  await page.goto(`${origin}/outer`);
  await waitFor(() => frameOf(page, '/site?t='));
  const previewed = frameOf(page, '/site?t=');
  await previewed.evaluate(() => window.parent.postMessage({ er: 'pa?' }, '*'));
  await previewed.evaluate(() => window.top.postMessage({ er: 'pa?' }, '*'));
  await page.waitForTimeout(600);
  assert.equal(asks.length, 0);
  const shell = frameOf(page, `/demo/${site}`);
  assert.equal(await shell.evaluate(() => document.getElementById('newtab').hidden), false, 'framed: Open in a tab is shown');
});

browserTest('the shell signs its window out on a 401 from the ticket watch, and on nothing else', async (t) => {
  const { origin, page, site } = await bench(t);
  let answer = 500;
  await page.route(`${origin}/demo/${site}/ticket`, (route) => route.fulfill({ status: answer, contentType: 'application/json', body: '{}' }));
  await page.goto(`${origin}/demo/${site}`);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(400);
  assert.equal(new URL(page.url()).pathname, `/demo/${site}`, 'a failed refresh keeps the window');
  answer = 401;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForURL(`${origin}/`, { timeout: 5000 });
});

browserTest('with the console on another origin than the widget, the chat renews its ticket through the shell, sends no ticket, and its questions are recorded in Chats', async (t) => {
  const s = await previewApp({ modules: [auth, preview, widget, ask] });
  await s.app.listen({ port: 0, host: '127.0.0.1' });
  const port = s.app.server.address().port;
  const consoleOrigin = `http://127.0.0.1:${port}`;
  const widgetOrigin = `http://localhost:${port}`;
  s.ctx.publicOrigin = () => widgetOrigin;
  await s.store.addOverride(s.site, { question: 'When are you open?', answer: 'From nine to five on weekdays.' });
  const browser = await launchChromium();
  t.after(async () => { await browser.close(); await s.close(); });
  const ctx = await browser.newContext();
  await ctx.clock.install();
  await ctx.addCookies([{ name: 'er_session', value: s.cookie().slice('er_session='.length), url: consoleOrigin }]);
  const asked = [], renewals = [];
  ctx.on('request', (r) => {
    if (/\/api\/tenants\/[^/]+\/ask$/.test(new URL(r.url()).pathname)) asked.push(JSON.parse(r.postData() ?? '{}'));
    if (r.url().includes('/ask-ticket')) renewals.push(new URL(r.url()));
  });
  const page = await ctx.newPage();
  await page.goto(`${consoleOrigin}/demo/${s.site}`);
  const previewed = page.frameLocator('#pf');
  await previewed.locator('button.bubble').click();
  const chat = previewed.frameLocator('iframe');
  const askOnce = async (q) => {
    const n = asked.length;
    await chat.locator('input.q').fill(q);
    await chat.locator('input.q').press('Enter');
    await chat.locator('button.send:not([disabled])').waitFor();
    assert.ok(await waitFor(async () => asked.length > n), 'the question was sent');
  };
  await askOnce('When are you open?');
  const first = asked[0].preview_ask;
  assert.ok(await s.ctx.previewTickets.verifyAsk(s.site, first), 'the first question carries the ticket of the previewed page');
  await new Promise((r) => setTimeout(r, 1100)); // a ticket minted a second later differs from the first
  await ctx.clock.fastForward(30000);
  assert.ok(await waitFor(async () => renewals.length > 0), 'the renewal request reached the shell across origins');
  assert.equal(renewals[0].origin, consoleOrigin);
  assert.equal(renewals[0].searchParams.get('pa'), null, 'no ticket left the chat frame');
  await page.waitForTimeout(300);
  await askOnce('When are you open?');
  const second = asked[1].preview_ask;
  assert.notEqual(second, first, 'the chat holds the ticket the shell minted');
  assert.ok(await s.ctx.previewTickets.verifyAsk(s.site, second));
  await s.ctx.answers.settled();
  assert.equal((await s.store.listConversations(s.site)).length, 2, 'questions from the Preview screen are recorded in Chats');
});
