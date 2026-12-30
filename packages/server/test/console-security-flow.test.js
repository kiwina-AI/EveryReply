// The Chat security keys flow in a browser: keys a test passed are applied and
// the secret leaves the field; a refused key keeps verification off and names
// the key; the switch rolls back when the check fails; the reset dialog asks
// before clearing. Cloudflare's script is a stand-in answering as the case says.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';

const S = JSON.parse(readFileSync(new URL('../../core/strings.json', import.meta.url), 'utf8'));
const k = (key) => S['console.chat-security.' + key];

/** Cloudflare's script, answering every challenge with a token or with an error code. */
function standIn(page, answer) {
  const body = answer.token
    ? `window.turnstile={render(b,o){setTimeout(()=>o.callback('tok'),50);return 1},remove(){}}`
    : `window.turnstile={render(b,o){setTimeout(()=>o['error-callback']('${answer.code}'),50);return 1},remove(){}}`;
  return page.route('https://challenges.cloudflare.com/**', (r) => r.fulfill({ contentType: 'text/javascript', body }));
}

function server(initial, verdict) {
  const s = { enabled: false, site_key: '', secret_set: false, ttl_minutes: 30, armed: false, proved_at: null, degraded: false, last_pass_at: null,
    muted: false, blocking: false, fault: null, refused_today: 0, ...initial };
  const sent = [];
  return {
    s, sent,
    routes: () => ({
      'GET /api/turnstile': () => s,
      'PUT /api/turnstile': () => { s.enabled = false; return s; },
      'POST /api/turnstile/test': () => {
        const v = verdict();
        if (v.ok) Object.assign(s, { site_key: 'shown', secret_set: true, proved_at: Date.now(), enabled: true });
        return v.ok ? { ok: true, ...s } : v;
      },
      'DELETE /api/turnstile/fault': () => { s.fault = null; return s; },
    }),
  };
}

async function open(c, browser, answer) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  await standIn(page, answer);
  await page.goto(`${c.base}/#security`);
  await page.waitForSelector('#ts-switch:not([disabled])');
  return page;
}
const text = (page, sel) => page.evaluate((x) => (document.querySelector(x)?.textContent ?? '').replace(/\s+/g, ' ').trim(), sel);

browserTest('keys a test passed are applied, switched on, and the secret leaves the field', { timeout: 120000 }, async () => {
  const srv = server({}, () => ({ ok: true }));
  const c = await startFixtureConsole({}, srv.routes);
  const browser = await launchChromium();
  try {
    const page = await open(c, browser, { token: true });
    assert.equal(await text(page, '#ts-primary'), k('keys.test-enable'));
    await page.fill('#ts-site', '0x4AAAAAAA-site');
    await page.fill('#ts-secret', '0x4BBB-secret');
    await page.click('#ts-primary');
    await page.waitForSelector('#ts-feedback.ok');
    assert.match(await text(page, '#ts-feedback'), new RegExp(k('result.passed')));
    assert.equal(await page.$('#ts-secret'), null, 'the secret field is gone once the keys are applied');
    assert.match(await text(page, '#ts-saved'), new RegExp(k('keys.secret-hidden').replace('.', '\\.')));
    assert.equal(await page.getAttribute('#ts-switch', 'aria-checked'), 'true');
  } finally { await browser.close(); c.close(); }
});

browserTest('a refused site key keeps verification off and names the site key', { timeout: 120000 }, async () => {
  const srv = server({}, () => ({ ok: false, error: 'x' }));
  const c = await startFixtureConsole({}, srv.routes);
  const browser = await launchChromium();
  try {
    const page = await open(c, browser, { code: '110100' });
    await page.fill('#ts-site', 'bad-site');
    await page.fill('#ts-secret', 'secret');
    await page.click('#ts-primary');
    await page.waitForSelector('#ts-feedback.error');
    const f = await text(page, '#ts-feedback');
    assert.ok(f.startsWith(S['console.chat-security.fault.invalid-site-key']), f);
    assert.ok(f.includes(k('result.switched-off')) || f.includes(k('result.still-off')), f);
    assert.equal(await page.getAttribute('#ts-switch', 'aria-checked'), 'false');
    assert.equal(await page.getAttribute('#ts-site', 'aria-invalid'), 'true');
  } finally { await browser.close(); c.close(); }
});

browserTest('a refused secret key on the switch reads Invalid secret key and the switch goes back off', { timeout: 120000 }, async () => {
  const srv = server({ site_key: 'site', secret_set: true }, () => ({ ok: false, error: 'x', refused: 'secret-key' }));
  const c = await startFixtureConsole({}, srv.routes);
  const browser = await launchChromium();
  try {
    const page = await open(c, browser, { token: true });
    await page.click('#ts-switch');
    await page.waitForSelector('#ts-feedback.error');
    assert.ok((await text(page, '#ts-feedback')).startsWith(S['console.chat-security.fault.invalid-secret-key']));
    assert.ok((await text(page, '#ts-feedback')).includes(k('result.switched-off')));
    assert.equal(await page.getAttribute('#ts-switch', 'aria-checked'), 'false');
  } finally { await browser.close(); c.close(); }
});

browserTest('Clear alert and reset activity asks first, and Keep alert keeps the report', { timeout: 120000 }, async () => {
  const srv = server({ enabled: true, site_key: 'site', secret_set: true, armed: true, proved_at: Date.now(), fault: { code: 'unavailable', host: 'www.bakery.example', at: Date.now() } }, () => ({ ok: true }));
  const c = await startFixtureConsole({}, srv.routes);
  const browser = await launchChromium();
  try {
    const page = await open(c, browser, { token: true });
    await page.waitForSelector('#ts-fault');
    await page.click('#ts-resetlink');
    await page.waitForSelector('#ts-reset[open]');
    await page.click('#ts-reset .sbutton:not(.danger)');
    await page.waitForTimeout(300);
    assert.notEqual(await page.$('#ts-fault'), null, 'Keep alert kept the report');
    await page.click('#ts-resetlink');
    await page.click('#ts-confirmreset');
    await page.waitForTimeout(500);
    assert.equal(await page.$('#ts-fault'), null);
    assert.match(await text(page, '#ts-statusline'), new RegExp(k('status.cleared').replace('.', '\\.')));
  } finally { await browser.close(); c.close(); }
});
