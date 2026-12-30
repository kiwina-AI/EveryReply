// Single sign-on addresses in the console: every start address states its mode,
// the parameters read once on load are all removed, and a refusal carried back
// to a signed-in console is shown in the Account screen's #ssomsg.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { consoleDocument, consoleStatic } from '../ui/serve.js';
import { landingScreen, strippedAddress, carriesParams, CARRIED_PARAMS } from '../ui/console/lib/landing.js';
import { ssoStart, SSO_MODES } from '../ui/console/lib/sso-address.js';
import { MODES } from '../src/sso/flow.js';

const ROOT = new URL('../', import.meta.url).pathname;
function walk(dir, out = []) {
  for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) walk(p, out); else if (p.endsWith('.js')) out.push(p); }
  return out;
}

test('the console and the server agree on the single sign-on modes, and an unknown mode is refused', () => {
  assert.deepEqual([...SSO_MODES].sort(), [...MODES].sort());
  for (const m of SSO_MODES) assert.equal(ssoStart('google', m), `/sso/google/start?mode=${m}`);
  assert.throws(() => ssoStart('google', /** @type {any} */ ('connect')));
});

test('every browser-side single sign-on start address states its mode', () => {
  const files = [...walk(join(ROOT, 'ui')), ...walk(join(ROOT, 'src/browser'))].map((f) => ({ path: relative(ROOT, f), text: readFileSync(f, 'utf8') }));
  const start = /['"`]\/start\b/;
  assert.ok(start.test("x + '/start'"));
  const bad = [];
  for (const f of files) f.text.split('\n').forEach((l, i) => {
    if (start.test(l) && !/mode=/.test(l)) bad.push(`${f.path}:${i + 1}`);
  });
  assert.deepEqual(bad, []);
});

test('every parameter read once on load is removed, other parameters and the fragment kept', () => {
  const url = new URL('https://er.example/?keep=1&sso=linked&sso_error=link_conflict&signed_out=idle#password');
  assert.ok(carriesParams(url));
  assert.equal(strippedAddress(url), '/?keep=1#password');
  for (const n of CARRIED_PARAMS) assert.ok(carriesParams(new URL(`https://er.example/?${n}=x`)), n);
  assert.equal(carriesParams(new URL('https://er.example/?keep=1#site')), false);
  assert.deepEqual(landingScreen(url, { signedIn: true }).carried, { idle: true, sso: 'link_conflict', ssoDone: 'linked' });
});

async function gather() {
  const mods = readdirSync(new URL('./', import.meta.url)).filter((f) => f.startsWith('ui-fixtures') && f.endsWith('.js'));
  return Promise.all(mods.map((f) => import(new URL(f, import.meta.url).href).then((m) => m.routes)));
}

browserTest('a refused Connect is shown on the Account screen of a signed-in console, and Connect starts in link mode', { timeout: 120000 }, async () => {
  const sets = (await gather()).filter((r) => typeof r === 'function');
  const routes = Object.assign({}, ...sets.map((r) => r({})), {
    'GET /api/sso/status': () => ({ public_url: 'https://assistant.example.com', enabled: true,
      providers: [{ id: 'google', configured: true }], linked: null, has_password: true }),
  });
  const server = createServer((req, res) => {
    const path = req.url.split('?')[0];
    if (path === '/' && req.method === 'GET') { const d = consoleDocument(); res.writeHead(200, d.headers).end(d.body); return; }
    const file = consoleStatic(path);
    if (file) { res.writeHead(200, { 'Content-Type': file.type }).end(readFileSync(file.file)); return; }
    if (path.startsWith('/sso/')) { res.writeHead(200, { 'Content-Type': 'text/plain' }).end('started'); return; }
    const route = routes[`${req.method} ${path}`];
    if (!route) { res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"Not found"}'); return; }
    req.resume();
    req.on('end', () => { const out = route(); const [st, body] = Array.isArray(out) ? out : [200, out]; res.writeHead(st, { 'Content-Type': 'application/json' }).end(JSON.stringify(body)); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await launchChromium();
  try {
    const page = await browser.newPage();
    await page.goto(`${base}/?sso_error=link_conflict#password`);
    await page.waitForSelector('#ssobox button', { timeout: 10000 });
    const strings = JSON.parse(readFileSync(new URL('../../core/strings.json', import.meta.url), 'utf8'));
    assert.equal((await page.textContent('#ssomsg')).trim(), strings['signin.sso.error.link-conflict']);
    assert.equal(new URL(page.url()).search, '');
    await page.goto(`${base}/?sso=linked#password`);
    await page.waitForSelector('#ssobox button', { timeout: 10000 });
    assert.equal(new URL(page.url()).search, '');
    assert.equal((await page.textContent('#ssomsg')).trim(), '');
    const [req] = await Promise.all([page.waitForRequest((r) => r.url().includes('/sso/')), page.click('#ssobox button')]);
    assert.equal(new URL(req.url()).pathname + new URL(req.url()).search, '/sso/google/start?mode=link');
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
});

test('a malformed escape in the address opens the default screen instead of stopping the console', () => {
  for (const h of ['#%', '#%E0%A4%A', '#site%']) assert.equal(landingScreen(new URL('https://er.example/' + h), { signedIn: true }).screen, 'site', h);
});
