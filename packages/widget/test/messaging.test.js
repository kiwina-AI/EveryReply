// Frame messaging in a real browser, with sandboxed (opaque-origin) senders as in
// the Preview: close by window identity, strip from the parent only
//, the preview ask-ticket renewal, and focus on open and close.
import { before, after } from 'node:test';
import { browserTest, browserSkipReason, launchChromium } from '../../core/test/helpers/browser.js';
import assert from 'node:assert/strict';
import { routeAll, siteConfig, openChat, chat, askTyped, API, SHOP, TENANT } from './helpers/harness.js';

let browser;
/** Polls a condition for up to 5 s: waits for an effect instead of guessing its delay. */
async function until(cond) {
  for (const end = Date.now() + 5000; Date.now() < end;) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
}

before(async () => { if (!browserSkipReason()) browser = await launchChromium(); });
after(async () => { await browser?.close(); });

async function withPage(width, opts, fn) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  try {
    const log = await routeAll(context, opts);
    const page = await context.newPage();
    await fn(page, log, context);
  } finally {
    await context.close();
  }
}

const shadow = (page, sel) => page.evaluate((s) => {
  const host = [...document.body.children].find((n) => n.shadowRoot);
  return !!host && !!host.shadowRoot.querySelector(s);
}, sel);

browserTest('close from the chat frame is accepted by window identity; a sibling window is ignored', async () => {
  const sibling = `<iframe id="sib" srcdoc="<script>parent.postMessage({er:'close'},'*')</script>"></iframe>`;
  await withPage(1280, { embed: `<script src="${API}/widget.js?tenant=${TENANT}" async></script>` }, async (page) => {
    await page.goto(SHOP);
    await openChat(page);
    await page.evaluate((html) => {
      document.body.insertAdjacentHTML('beforeend', html);
      window.postMessage({ er: 'close' }, '*');
    }, sibling);
    await page.waitForTimeout(300);
    assert.equal(await shadow(page, 'iframe.open'), true, 'a close from another window left the chat open');
    await chat(page).locator('button.x').click();
    await page.locator('button.bubble').waitFor();
    assert.equal(await shadow(page, 'iframe.open'), false);
    assert.equal(await shadow(page, 'iframe'), true, 'the frame is kept for the life of the page');
  });
});

browserTest('strip is accepted from the parent only, as a number 0..400', async () => {
  await withPage(1280, {}, async (page) => {
    await page.goto(SHOP);
    await openChat(page);
    const pad = () => chat(page).locator('form.ask').evaluate((f) => getComputedStyle(f).paddingBottom);
    const post = (data) => page.evaluate((d) => {
      const host = [...document.body.children].find((n) => n.shadowRoot);
      host.shadowRoot.querySelector('iframe').contentWindow.postMessage(d, '*');
    }, data);
    await post({ er: 'strip', px: 37 });
    await until(async () => (await pad()) === '37px');
    assert.equal(await pad(), '37px');
    for (const bad of [{ er: 'strip', px: 401 }, { er: 'strip', px: -1 }, { er: 'strip', px: '12' }, { er: 'strip', px: NaN }, 'strip', null, [1], { px: 5 }]) {
      await post(bad);
    }
    await chat(page).locator('form.ask').evaluate(() => new Promise((r) => setTimeout(r, 100)));
    assert.equal(await pad(), '37px', 'malformed strip messages were ignored');
    await chat(page).locator('form.ask').evaluate(() => { window.postMessage({ er: 'strip', px: 99 }, '*'); return new Promise((r) => setTimeout(r, 100)); });
    assert.equal(await pad(), '37px', 'the frame ignored a strip from itself');
    await post({ er: 'strip', px: 0 });
    await until(async () => (await pad()) === '10px');
    assert.equal(await pad(), '10px', '0 clears the strip');
  });
});

browserTest('desktop: open moves focus into the input; close returns it to the bubble', async () => {
  await withPage(1280, {}, async (page) => {
    await page.goto(SHOP);
    await openChat(page);
    await chat(page).locator('input.q:focus').waitFor({ timeout: 3000 });
    await chat(page).locator('input.q').press('Escape');
    await page.locator('button.bubble').waitFor();
    const focused = await page.evaluate(() => {
      const host = [...document.body.children].find((n) => n.shadowRoot);
      return document.activeElement === host && host.shadowRoot.activeElement?.className;
    });
    assert.equal(focused, 'bubble');
    await askTypedAfterReopen(page);
  });
});

async function askTypedAfterReopen(page) {
  await page.locator('button.bubble').click();
  await askTyped(page, 'What are your opening hours?');
  await chat(page).locator('input.q:focus').waitFor({ timeout: 3000 });
  assert.equal(await chat(page).locator('.msg.me').count(), 1, 'reopening shows the same conversation');
}

browserTest('phone: opening does not focus the input (the keyboard would cover the chat)', async () => {
  await withPage(390, {}, async (page) => {
    await page.goto(SHOP);
    await openChat(page);
    await page.waitForTimeout(300);
    assert.equal(await chat(page).locator('input.q:focus').count(), 0);
    const box = await page.locator('iframe').boundingBox();
    assert.deepEqual([box.x, box.y, box.width], [0, 0, 390], 'full-screen sheet anchored at the top');
  });
});

browserTest('preview in a sandboxed page: frame opaque, close works, pa renewed from the top window only', async () => {
  const shell = `<!doctype html><body><iframe id="site" sandbox="allow-scripts allow-popups allow-forms" style="width:800px;height:800px" src="${API}/demo-site"></iframe>
<script>window.asked = [];
addEventListener('message', (e) => {
  if (!e.data || e.data.er !== 'pa?') return;
  window.asked.push(e.data.pa);
  e.source.postMessage({ er: 'pa', pa: 'fresh-ticket.2' }, '*');
});</script></body>`;
  const site = `<!doctype html><body><p>Example Shop</p><script src="${API}/widget.js?tenant=${TENANT}&pa=held-ticket.1" data-preview="1" async></script>
<script>setInterval(() => {
  const h = [...document.body.children].find((n) => n.shadowRoot);
  const f = h && h.shadowRoot.querySelector('iframe');
  if (f && f.contentWindow) f.contentWindow.postMessage({ er: 'pa', pa: 'evil-ticket.9' }, '*');
}, 1000);</script></body>`;
  const asks = [];
  await withPage(1280, {
    config: siteConfig({ preview_ask: 'held-ticket.1' }),
    pages: { [`${API}/shell`]: shell, [`${API}/demo-site`]: site },
    ask: (body) => { asks.push(body); return { answer: 'ok', sources: [], sig: 's', suggestions: [] }; },
  }, async (page, log, context) => {
    await context.clock.install();
    await page.goto(`${API}/shell`);
    const site = page.frameLocator('#site');
    await site.locator('button.bubble').click();
    const frame = site.frameLocator('iframe');
    await frame.locator('.panel').waitFor();
    const frameUrl = log.find((r) => r.url.includes('/widget/frame')).url;
    assert.match(frameUrl, /preview=1/);
    assert.match(frameUrl, /pa=held-ticket\.1/);
    await frame.locator('input.q').fill('First question');
    await frame.locator('input.q').press('Enter');
    await frame.locator('button.send:not([disabled])').waitFor();
    assert.equal(asks[0].preview_ask, 'held-ticket.1');
    await context.clock.fastForward(30000);
    await page.waitForFunction(() => window.asked.length > 0);
    assert.equal(await page.evaluate(() => window.asked[0]), undefined, 'the renewal request never carries the held ticket');
    await frame.locator('input.q').fill('Second question');
    await frame.locator('input.q').press('Enter');
    await frame.locator('button.send:not([disabled])').waitFor();
    assert.equal(asks[1].preview_ask, 'fresh-ticket.2', 'the top window renewed the ticket; the sandboxed parent could not');
    await frame.locator('button.x').click();
    await site.locator('button.bubble').waitFor();
    const open = await site.locator('iframe.open').count();
    assert.equal(open, 0, 'close works from an opaque-origin frame');
    assert.ok(!log.some((r) => r.url.includes('challenges.cloudflare.com')), 'no challenge in the Preview');
  });
});

browserTest('a preview question with no ticket from the top window is never sent as a visitor question', async () => {
  const shell = `<!doctype html><body><iframe id="site" sandbox="allow-scripts allow-popups allow-forms" style="width:800px;height:800px" src="${API}/demo-site"></iframe>
<script>window.asked = 0; addEventListener('message', (e) => { if (e.data && e.data.er === 'pa?') window.asked += 1; });</script></body>`;
  const site = `<!doctype html><body><p>Example Shop</p><script src="${API}/widget.js?tenant=${TENANT}" data-preview="1" async></script></body>`;
  const asks = [];
  await withPage(1280, {
    config: siteConfig({}),
    pages: { [`${API}/shell`]: shell, [`${API}/demo-site`]: site },
    ask: (body) => { asks.push(body); return { answer: 'ok', sources: [], sig: 's', suggestions: [] }; },
  }, async (page, log, context) => {
    await context.clock.install();
    await page.goto(`${API}/shell`);
    const frameSite = page.frameLocator('#site');
    await frameSite.locator('button.bubble').click();
    const frame = frameSite.frameLocator('iframe');
    await frame.locator('.panel').waitFor();
    await frame.locator('input.q').fill('First question');
    await frame.locator('input.q').press('Enter');
    await context.clock.fastForward(11000);
    await frame.locator('button.send:not([disabled])').waitFor();
    assert.equal(asks.length, 0, 'nothing reached the ask route without a ticket');
    assert.ok(await page.evaluate(() => window.asked) > 1, 'the ticket was asked for again while waiting');
  });
});
