// The conversation in a real browser: request bodies, history, menu and chips,
// error sentences, timeouts, visitor verification, uploads, demonstrations, and the
// launcher on hostile host pages.
import { before, after } from 'node:test';
import { browserTest, browserSkipReason, launchChromium } from '../../core/test/helpers/browser.js';
import assert from 'node:assert/strict';
import { t } from '../../core/src/strings.js';
import { routeAll, siteConfig, openChat, chat, askTyped, API, SHOP, TENANT } from './helpers/harness.js';

let browser;
before(async () => { if (!browserSkipReason()) browser = await launchChromium(); });
after(async () => { await browser?.close(); });

async function withPage(opts, fn, ctx = {}) {
  const context = await browser.newContext({ viewport: { width: ctx.width ?? 1280, height: 900 }, reducedMotion: ctx.reducedMotion });
  try {
    const log = await routeAll(context, opts);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e));
    await fn(page, log, context);
    assert.deepEqual(errors, [], 'no script error on the page');
  } finally {
    await context.close();
  }
}
const lastBot = (page) => chat(page).locator('.msg.bot').last().innerText();
const ok = (answer, extra = {}) => ({ answer, sources: ['https://shop.example.com/a'], sig: 'sig-' + answer.length, suggestions: [], ...extra });

browserTest('asking: body, history of signed turns capped at 6, one session id, menu then chips', async () => {
  const bodies = [];
  await withPage({ ask: (b) => { bodies.push(b); return ok(`Answer ${bodies.length}`, { suggestions: bodies.length === 1 ? ['Do you deliver?', 'Where are you?'] : [] }); } }, async (page) => {
    await page.goto(SHOP);
    await openChat(page);
    await chat(page).locator('.menu button', { hasText: 'Do you ship internationally?' }).click();
    await chat(page).locator('button.send:not([disabled])').waitFor();
    assert.equal(await chat(page).locator('.menu').count(), 0, 'menu removed at the first question');
    assert.equal(await chat(page).locator('.qr button').count(), 2);
    await chat(page).locator('.qr button', { hasText: 'Where are you?' }).click();
    await chat(page).locator('button.send:not([disabled])').waitFor();
    assert.equal(await chat(page).locator('.qr').count(), 0, 'chips replaced after the next answer');
    for (let i = 0; i < 6; i++) await askTyped(page, `Question ${i}`);
    assert.equal(bodies[0].question, 'Do you ship internationally?');
    assert.deepEqual(bodies[0].history, []);
    assert.equal(bodies[1].history.length, 1);
    assert.deepEqual(bodies[1].history[0], { question: 'Do you ship internationally?', answer: 'Answer 1', sources: ['https://shop.example.com/a'], sig: 'sig-8' });
    assert.equal(bodies.at(-1).history.length, 6);
    assert.equal(new Set(bodies.map((b) => b.session_id)).size, 1);
    for (const b of bodies) assert.ok(!('pass' in b) && !('preview_ask' in b) && !('try_key' in b));
    assert.equal(await chat(page).locator('.msg.me').first().evaluate((n) => n.innerHTML), 'Do you ship internationally?');
    const storage = await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie]);
    assert.deepEqual(storage, [0, 0, ''], 'nothing stored in the visitor browser');
  });
});

browserTest('replies: error text verbatim, non-JSON and network sentences, Send enabled again', async () => {
  const replies = [
    [503, { error: 'Closed for lunch.', code: 'closed', closed: true }],
    [502, '<html>Bad gateway</html>'],
    [429, { error: t('api.error.ask.unavailable'), code: 'rate_limited' }],
  ];
  await withPage({ ask: async (b, route) => (replies.length ? replies.shift() : (await route.abort('failed'), undefined)) }, async (page) => {
    await page.goto(SHOP);
    await openChat(page);
    await askTyped(page, 'One');
    assert.equal(await lastBot(page), 'Closed for lunch.');
    await askTyped(page, 'Two');
    assert.equal(await lastBot(page), t('widget.error.unreadable-response'));
    await askTyped(page, 'Three');
    assert.equal(await lastBot(page), t('api.error.ask.unavailable'));
    await askTyped(page, 'Four');
    assert.equal(await lastBot(page), t('widget.error.network'));
  });
});

browserTest('a request with no reply is abandoned after 120 s and Send comes back', async () => {
  await withPage({ ask: () => undefined }, async (page, log, context) => {
    await context.clock.install();
    await page.goto(SHOP);
    await openChat(page);
    await askTyped(page, 'Hello?', { settle: false });
    await chat(page).locator('.dots').waitFor();
    const anim = await chat(page).locator('.dots').evaluate((n) => getComputedStyle(n).animationName);
    assert.equal(anim, 'b', 'the typing dots animate');
    assert.equal(await chat(page).locator('button.send[disabled]').count(), 1);
    await context.clock.fastForward(120000);
    await chat(page).locator('button.send:not([disabled])').waitFor();
    assert.equal(await lastBot(page), t('widget.error.network'));
  });
});

browserTest('reduced motion stops the typing dots', async () => {
  await withPage({ ask: () => undefined }, async (page) => {
    await page.goto(SHOP);
    await openChat(page);
    await askTyped(page, 'Hello?', { settle: false });
    const anim = await chat(page).locator('.dots').evaluate((n) => getComputedStyle(n).animationName);
    assert.equal(anim, 'none');
  }, { reducedMotion: 'reduce' });
});

const FAKE_TURNSTILE = `window.turnstile = { n: 0,
  render(box, o) { const r = box.getBoundingClientRect(); window.__box = [r.left, r.width, r.height, box.getAttribute('aria-hidden')];
    setTimeout(() => o.callback('token-' + (++this.n)), 20); return this.n; },
  remove() {} };`;
const turnstile = (mode) => async (route, url) => {
  if (url.hostname !== 'challenges.cloudflare.com') return false;
  if (mode === 'blocked') await route.abort('blockedbyclient');
  else await route.fulfill({ status: 200, contentType: 'application/javascript', body: FAKE_TURNSTILE });
  return true;
};

browserTest('verification: the credential rides with the question; needs_verification retries once', async () => {
  const passes = [];
  const asks = [];
  let issued = 0;
  await withPage({
    config: siteConfig({ turnstile_sitekey: '1x00000000000000000000AA' }),
    extra: turnstile('ok'),
    pass: (b) => { passes.push(b); issued++; return { required: true, pass: `v1.${issued}`, expires_at: Math.floor(Date.now() / 1000) + 3600 }; },
    ask: (b) => { asks.push(b); return asks.length === 2 ? { error: 'needs', code: 'needs_verification', sources: [] } : ok('fine'); },
  }, async (page) => {
    await page.goto(SHOP);
    await openChat(page);
    await askTyped(page, 'One');
    assert.equal(asks[0].pass, 'v1.1');
    assert.equal(passes[0].token, 'token-1');
    const box = await chat(page).locator('body').evaluate(() => window.__box);
    assert.deepEqual(box, [-9999, 300, 65, 'true'], 'off-screen 300x65 container');
    await askTyped(page, 'Two');
    assert.equal(asks.length, 3, 'one silent retry');
    assert.equal(asks[2].pass, 'v1.2', 'the retry carries a fresh credential');
    assert.equal(await lastBot(page), 'fine');
  });
});

browserTest('verification: a blocked challenge is reported once and the question still goes', async () => {
  const passes = [];
  const asks = [];
  await withPage({
    config: siteConfig({ turnstile_sitekey: '1x00000000000000000000AA' }),
    extra: turnstile('blocked'),
    pass: (b) => { passes.push(b); return { required: true, recorded: true }; },
    ask: (b) => { asks.push(b); return ok('fine'); },
  }, async (page) => {
    await page.goto(SHOP);
    await openChat(page);
    const t0 = Date.now();
    await askTyped(page, 'One');
    assert.ok(Date.now() - t0 < 4000, 'never held past 2500 ms');
    assert.ok(!('pass' in asks[0]));
    assert.deepEqual(passes, [{ error_code: 'unavailable' }]);
    const scripts = await chat(page).locator('body').evaluate(() => document.querySelectorAll('script[src*="challenges"]').length);
    assert.equal(scripts, 0, 'the failed script element is removed so a later attempt loads it again');
  });
});

browserTest('upload: multipart fields in order, caption and name in the bubble, busy while sending', async () => {
  let body = '';
  await withPage({ upload: (b) => { body = b; return { ok: true, answer: t('answer.en.attachment-received') }; } }, async (page) => {
    await page.goto(SHOP);
    await openChat(page);
    await chat(page).locator('input.q').fill('  My leak  ');
    await chat(page).locator('input[type=file]').setInputFiles({ name: 'leak.png', mimeType: 'image/png', buffer: Buffer.from('png') });
    await chat(page).locator('.clip:not(.busy)').waitFor();
    const names = [...body.matchAll(/; name="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(names, ['session_id', 'caption', 'file']);
    assert.equal(await chat(page).locator('.msg.me').last().innerText(), 'My leak\nleak.png');
    assert.equal(await lastBot(page), t('answer.en.attachment-received'));
    assert.equal(await chat(page).locator('input.q').inputValue(), '');
    assert.equal(await chat(page).locator('.menu').count(), 1, 'an upload is not a question');
  });
});

browserTest('demonstration: opens by itself, notice beneath the disclosure, no attach, key sent', async () => {
  const asks = [];
  await withPage({
    config: siteConfig({ try_key: 'demo-key', notice: 'This demo is not operated by or affiliated with Example Shop.', turnstile_sitekey: 'x' }),
    embed: `<script src="${API}/widget.js?tenant=${TENANT}&key=demo-key" async></script>`,
    ask: (b) => { asks.push(b); return ok('fine'); },
  }, async (page, log) => {
    await page.goto(SHOP);
    await chat(page).locator('.panel').waitFor();
    assert.match(log.find((r) => r.url.includes('/widget/frame')).url, /key=demo-key/);
    assert.equal(await chat(page).locator('.ai').innerText(), `${t('widget.disclosure.ai')}\nThis demo is not operated by or affiliated with Example Shop.`);
    assert.equal(await chat(page).locator('.clip').isVisible(), false);
    await askTyped(page, 'One');
    assert.equal(asks[0].try_key, 'demo-key');
    assert.ok(!log.some((r) => r.url.includes('challenges.cloudflare.com')), 'no challenge for a demonstration');
  });
});

browserTest('launcher: works from <head>, without async, under a strict host policy', async () => {
  await withPage({
    embedInHead: true,
    embed: `<script src="${API}/widget.js?tenant=${TENANT}" data-bottom="100"></script>`,
    shopHeaders: { 'content-security-policy': `default-src 'none'; script-src ${API}; style-src 'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='; img-src ${API}; frame-src ${API}` },
  }, async (page) => {
    await page.goto(SHOP);
    const box = await page.locator('button.bubble').boundingBox();
    assert.deepEqual([box.width, box.height], [56, 56], 'styled despite the host policy');
    assert.equal(box.y + box.height, 900 - 100, 'data-bottom raises the bubble');
    await openChat(page);
    const frame = await page.locator('iframe.open').boundingBox();
    assert.equal(frame.y + frame.height, 900 - 168, 'panel bottom at data-bottom + 68');
  });
});

browserTest('launcher: a refused glyph shows the emoji; a failed picture falls back to the glyph', async () => {
  await withPage({ config: siteConfig({ icon: '<image href="https://evil.example.com/x.png"/>' }) }, async (page) => {
    await page.goto(SHOP);
    assert.equal(await page.locator('button.bubble').innerText(), t('widget.launcher.glyph-fallback'));
  });
  await withPage({ config: siteConfig({ bubble_image: `/api/tenants/${TENANT}/bubble.png` }) }, async (page) => {
    await page.goto(SHOP);
    await page.locator('button.bubble svg').waitFor();
    assert.equal(await page.locator('button.bubble img').count(), 0);
    assert.equal(await page.locator('button.bubble').getAttribute('aria-label'), "Example Shop's chatbot");
  });
});

browserTest('launcher: no tenant, no bubble and no error; links and attachments open a new tab', async () => {
  await withPage({ config: siteConfig({ tenant: '' }) }, async (page) => {
    await page.goto(SHOP);
    await page.waitForTimeout(300);
    assert.equal(await page.locator('button.bubble').count(), 0);
  });
  await withPage({ ask: () => ok('See [Hours](https://shop.example.com/hours) or javascript:alert(1)', {
    attachment: { url: `${API}/files/list.pdf`, name: 'a-very-long-price-list-for-the-whole-year.pdf', mime: 'application/pdf', size: 48213, inline: false },
  }) }, async (page) => {
    await page.goto(SHOP);
    await openChat(page);
    await askTyped(page, 'Hours?');
    const links = await chat(page).locator('.msg.bot a').evaluateAll((as) => as.map((a) => [a.getAttribute('href'), a.target, a.rel]));
    assert.deepEqual(links, [
      ['https://shop.example.com/hours', '_blank', 'noopener noreferrer'],
      [`${API}/files/list.pdf`, '_blank', 'noopener noreferrer'],
    ]);
    assert.equal(await chat(page).locator('.fname').innerText(), 'a-very-long-price-list-….pdf');
    assert.equal(await chat(page).locator('.fmeta').innerText(), 'PDF · 47 KB');
    assert.equal(await chat(page).locator('.glyph').innerText(), 'PDF');
  });
});
