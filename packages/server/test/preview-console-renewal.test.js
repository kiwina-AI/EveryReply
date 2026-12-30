// The preview chat inside the console's Preview screen: the console is the top
// window, the Preview shell is framed and answers nobody, and the console renews
// the chat's ask ticket. Questions asked after the first ticket would have
// expired stay preview questions and are never recorded.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { previewApp } from './helpers/preview-app.js';
import { browserTest, launchChromium } from '../../core/test/helpers/browser.js';

const ROUTES = new URL('../src/routes/', import.meta.url);
const UI = new URL('../ui/', import.meta.url).pathname;
const COVERED = new Set(['console/lib/preview-renewal.js']);

function uiFiles(dir = UI, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) uiFiles(p, out); else if (n.endsWith('.js')) out.push(p);
  }
  return out;
}

test('every message handler of the console is driven by this file', () => {
  const handlers = uiFiles().filter((f) => /addEventListener\(\s*['"]message['"]/.test(readFileSync(f, 'utf8'))).map((f) => relative(UI, f));
  assert.ok(handlers.length > 0, 'no handler found');
  assert.deepEqual(handlers.filter((f) => !COVERED.has(f)), []);
});

async function allRoutes() {
  const files = readdirSync(ROUTES).filter((f) => f.endsWith('.js'));
  return Promise.all(files.map((f) => import(new URL(f, ROUTES).href)));
}

const waitFor = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); }
  return false;
};

/** @param {any} t */
async function bench(t) {
  const s = await previewApp({ modules: await allRoutes() });
  await s.app.listen({ port: 0, host: '127.0.0.1' });
  const origin = `http://127.0.0.1:${s.app.server.address().port}`;
  s.ctx.publicOrigin = () => origin;
  await s.store.addOverride(s.site, { question: 'When are you open?', answer: 'From nine to five on weekdays.' });
  const browser = await launchChromium();
  t.after(async () => { await browser.close(); await s.close(); });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.clock.install();
  await ctx.addCookies([{ name: 'er_session', value: s.cookie().slice('er_session='.length), url: origin }]);
  const asked = [], renewals = [];
  ctx.on('request', (r) => {
    if (/\/api\/tenants\/[^/]+\/ask$/.test(new URL(r.url()).pathname)) asked.push(JSON.parse(r.postData() ?? '{}'));
    if (r.url().includes('/ask-ticket')) renewals.push(r);
  });
  const page = await ctx.newPage();
  return { s, origin, ctx, page, asked, renewals };
}

browserTest('in the console Preview screen the console renews the chat ticket and its questions are recorded in Chats', async (t) => {
  const { s, origin, ctx, page, asked, renewals } = await bench(t);
  await page.goto(`${origin}/#demo`);
  const previewed = page.frameLocator('#demo-frame').frameLocator('#pf');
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
  assert.ok(await waitFor(async () => renewals.length > 0), 'the console asked the server for a fresh ticket');
  assert.equal(new URL(renewals[0].url()).pathname, `/demo/${s.site}/ask-ticket`);
  assert.match(renewals[0].headers()['x-er-idle'] ?? '', /^\d+$/, 'the renewal reports X-ER-Idle');
  await page.waitForTimeout(300);
  await askOnce('When are you open?');
  const second = asked[1].preview_ask;
  assert.notEqual(second, first, 'the chat holds the ticket the console minted');
  assert.ok(await s.ctx.previewTickets.verifyAsk(s.site, second));
  await s.ctx.answers.settled();
  assert.equal((await s.store.listConversations(s.site)).length, 2, 'questions from the Preview screen are recorded in Chats');
});

browserTest('the console answers no renewal from outside the preview frame and no malformed message', async (t) => {
  const { origin, page, renewals } = await bench(t);
  await page.goto(`${origin}/#demo`);
  await page.frameLocator('#demo-frame').frameLocator('#pf').locator('body').waitFor();
  await page.evaluate(() => { const f = document.createElement('iframe'); f.id = 'stranger'; document.body.appendChild(f); });
  const stranger = page.frames().find((f) => f.name() === 'stranger');
  assert.ok(stranger, 'no stranger frame');
  await stranger.evaluate(() => window.top.postMessage({ er: 'pa?' }, '*'));
  await page.evaluate(() => window.postMessage({ er: 'pa?' }, '*'));
  const shell = page.frames().find((f) => f.parentFrame() === page.mainFrame() && f.url().includes('/demo/'));
  for (const m of [null, 'pa?', 42, [], { pa: 'x' }, { er: 'pa' }, { er: 'PA?' }]) await shell.evaluate((x) => window.top.postMessage(x, '*'), m);
  await page.waitForTimeout(600);
  assert.equal(renewals.length, 0, 'a stranger or a malformed message costs nothing');
  await shell.evaluate(() => window.top.postMessage({ er: 'pa?' }, '*'));
  assert.ok(await waitFor(async () => renewals.length === 1), 'the shell frame is answered on the Preview screen');
});
