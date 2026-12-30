// GET /setup: the claim page for a valid token, the closed page (410) for every
// other case, the same headers on both, and the claim script in a browser.
//.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { previewApp, addAdmin } from './helpers/preview-app.js';
import { mintSetupToken } from '../src/auth/setup-token.js';
import { claimPage, closedPage, CLAIM_SCRIPT_HASH } from '../src/pages/setup-page.js';
import { BUCKETS } from '../src/http/ratelimit.js';
import { browserTest, launchChromium } from '../../core/test/helpers/browser.js';

const CSP = (h) => `default-src 'none'; script-src 'sha256-${h}'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`;

async function unclaimed(env = {}) {
  const s = await previewApp({ admin: false, env: { RATE_LIMIT_SETUP: '0', ...env }, publicOrigin: () => 'https://er.example.com' });
  return { ...s, token: await mintSetupToken(s.store, 3600000) };
}

function assertHeaders(r) {
  assert.equal(r.headers['content-security-policy'], CSP(CLAIM_SCRIPT_HASH));
  assert.equal(r.headers['x-frame-options'], 'DENY', '');
  assert.equal(r.headers['referrer-policy'], 'no-referrer', '');
  assert.equal(r.headers['cache-control'], 'no-store', '');
  assert.match(r.headers['content-type'], /^text\/html; charset=utf-8/);
  assert.equal(r.headers['strict-transport-security'], undefined, 'HSTS only over https');
}

test('a valid token gets the claim page with the hash of its one inline script', async () => {
  const s = await unclaimed();
  try {
    const r = await s.app.inject({ url: `/setup?token=${s.token}` });
    assert.equal(r.statusCode, 200);
    assertHeaders(r);
    const scripts = [...r.body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.equal(scripts.length, 1);
    assert.equal(createHash('sha256').update(scripts[0]).digest('base64'), CLAIM_SCRIPT_HASH, '');
    assert.match(r.body, /<input id="email" type="text"/, 'a text field: admin@localhost is not blocked by the browser');
    assert.match(r.body, /<div class="alt" id="alt"><\/div>/, 'no provider configured: an empty group, no button');
    assert.doesNotMatch(scripts[0], /<\/|<!--/, 'the embedded words cannot close the script');
    assert.doesNotMatch(r.body, /<link rel="stylesheet"|<script src=/, 'self-contained');
  } finally { await s.close(); }
});

test('every invalid case gets the same closed page with 410', async () => {
  const s = await unclaimed();
  try {
    const bodies = new Set();
    for (const q of ['', '?token=', '?token=x', `?token=${'A'.repeat(43)}`, `?token=${s.token}&token=x`]) {
      const r = await s.app.inject({ url: `/setup${q}` });
      assert.equal(r.statusCode, 410, q);
      assertHeaders(r);
      bodies.add(r.body);
    }
    await addAdmin(s.store);
    const claimed = await s.app.inject({ url: `/setup?token=${await mintSetupToken(s.store, 3600000)}` });
    assert.equal(claimed.statusCode, 410, 'an administrator exists');
    bodies.add(claimed.body);
    assert.equal(bodies.size, 1, 'never distinguishable by reason');
    assert.match(claimed.body, /<a href="\/">sign in<\/a>/);
    assert.doesNotMatch(claimed.body, /<script/);
  } finally { await s.close(); }
});

test('configured providers get sign-up buttons; HSTS over https', async () => {
  const s = await unclaimed({ SSO_GOOGLE_CLIENT_ID: 'id.apps.example.com', SSO_GOOGLE_CLIENT_SECRET: 'x' });
  try {
    const r = await s.app.inject({ url: `/setup?token=${s.token}` });
    assert.match(r.body, /<div class="alt" id="alt"><button type="button" class="brandbtn gbtn" data-provider="google"><svg[\s\S]*?<span class="brandtext">Sign up with Google<\/span><\/button><\/div>/);
    assert.doesNotMatch(r.body, /data-provider="microsoft"/);
  } finally { await s.close(); }
  assert.equal(claimPage({ https: true }).headers['Strict-Transport-Security'], 'max-age=31536000', '');
  assert.equal(closedPage({ https: true }).headers['Strict-Transport-Security'], 'max-age=31536000');
});

test('/setup is in the setup rate-limit bucket', () => {
  const b = BUCKETS.find((x) => x.name === 'setup');
  assert.ok(b && b.match('/setup') && b.match('/api/setup'));
});

browserTest('the claim script shows each error and clears it on input', async (t) => {
  const s = await unclaimed();
  await s.app.listen({ port: 0, host: '127.0.0.1' });
  const origin = `http://127.0.0.1:${s.app.server.address().port}`;
  const browser = await launchChromium();
  t.after(async () => { await browser.close(); await s.close(); });
  const page = await browser.newPage();
  const posted = [];
  let reply = { status: 400, body: { error: 'The password must have 12 characters or more.', code: 'password_too_weak', rules: 'at least 12 characters' } };
  await page.route(`${origin}/api/setup`, (route) => {
    posted.push(JSON.parse(route.request().postData()));
    if (!reply) return route.abort();
    return route.fulfill({ status: reply.status, contentType: 'application/json', body: JSON.stringify(reply.body) });
  });
  await page.goto(`${origin}/setup?token=${s.token}`);
  await page.fill('#email', 'admin@localhost');
  await page.fill('#password', 'short');
  await page.fill('#password2', 'other');
  await page.click('button[type=submit]');
  assert.equal(await page.textContent('#err'), 'The two passwords do not match.');
  assert.equal(posted.length, 0, 'a mismatch is caught before sending');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'password2');
  await page.fill('#password2', 'short');
  assert.equal(await page.textContent('#err'), '', 'cleared on input');
  await page.click('#show');
  assert.equal(await page.getAttribute('#password', 'type'), 'text');
  assert.equal(await page.getAttribute('#password2', 'type'), 'text');
  await page.click('button[type=submit]');
  await page.waitForFunction(() => document.getElementById('err').textContent !== '');
  assert.equal(await page.textContent('#err'), 'The password must have 12 characters or more.');
  assert.equal(await page.textContent('#rule'), 'The password must have at least 12 characters.');
  assert.deepEqual(posted[0], { token: s.token, email: 'admin@localhost', password: 'short' });
  reply = null;
  await page.click('button[type=submit]');
  await page.waitForFunction(() => document.getElementById('err').textContent === 'Could not reach the server.');
  reply = { status: 200, body: { ok: true, email: 'admin@localhost' } };
  await page.click('button[type=submit]');
  await page.waitForURL(`${origin}/`);
});
