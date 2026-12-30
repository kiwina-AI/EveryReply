// Every route that changes something before the caller is identified applies
// the one rule for a change sent by another site, or is named here as a route
// visitors are meant to call from their own websites. The routes are taken from
// the product's own route modules, so a route added later joins the subjects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerApp } from './helpers/answer-app.js';
import { loadRouteModules } from '../src/http/routes.js';
import { sourceFiles } from './helpers/source.js';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

// A public route that changes something and is meant to be called from another
// website, with what binds it instead of the other-site rule.
const BY_DESIGN = {
  '/api/tenants/:id/ask': 'the widget on a visitor\'s own website, bound by the site identifier and the visitor allowance',
  '/api/tenants/:id/upload': 'the widget on a visitor\'s own website, bound by the site identifier and the upload limits',
  '/api/tenants/:id/pass': 'the widget asking for a visitor pass from the website it is embedded in',
  '/api/try/build': 'the demonstration page on the product\'s own website, bound by the allowed origins',
  '/api/try/ask': 'the demonstration page, bound by the demonstration key',
  '/api/try/view': 'the demonstration page recording that it was opened',
  '/sso/:id/callback': 'a top-level return from the single sign-on provider, bound by the flow state',
  '/sso/:id/start': 'the start of a single sign-on flow, which sets no session of its own',
};

test('every public route that changes something applies the rule or is named', async () => {
  const a = await answerApp({ allRoutes: true });
  try {
    const files = sourceFiles();
    const mods = await loadRouteModules();
    const changing = [];
    assert.ok(mods.length > 5, `${mods.length} route modules found`);
    for (const { mod } of mods) {
      for (const r of mod.routes(a.ctx)) {
        if (SAFE.has(r.method) || r.access !== 'public') continue;
        changing.push({ ...r, mod });
      }
    }
    assert.ok(changing.length >= 6, `public changing routes found: ${changing.map((r) => r.url).join(', ')}`);
    const unruled = [];
    for (const r of changing) {
      if (r.url in BY_DESIGN) continue;
      const source = files.find((f) => f.text.includes(`url: '${r.url}'`) && f.path.includes('/src/'));
      assert.ok(source, `${r.url} is declared in no source file this case can find`);
      if (!/changeFromAnotherSite\(/.test(source.text)) unruled.push(`${r.url} (${source.path})`);
    }
    assert.deepEqual(unruled, [], 'a public route changes something with no rule for a request sent by another site');
  } finally { await a.close(); }
});

const SITES = ['cross-site', 'same-site'];

test('no sign-in, sign-out or setup sent by another site touches the session cookie', async () => {
  const a = await answerApp({ allRoutes: true });
  try {
    for (const site of SITES) {
      const headers = { 'content-type': 'application/json', 'sec-fetch-site': site };
      const login = await a.inject({ method: 'POST', url: '/api/login', headers, payload: { email: 'admin@example.com', password: 'Correct-Horse-9' } });
      assert.equal(login.headers['set-cookie'], undefined, `${site}: a sign-in set a cookie`);
      const out = await a.inject({ method: 'POST', url: '/api/logout', headers: { ...headers, cookie: a.cookie } });
      assert.equal(out.headers['set-cookie'], undefined, `${site}: a sign-out cleared the cookie`);
      const setup = await a.inject({ method: 'POST', url: '/api/setup', headers, payload: { token: 'x'.repeat(43), email: 'late@example.com', password: 'Correct-Horse-9' } });
      assert.equal(setup.headers['set-cookie'], undefined, `${site}: a setup set a cookie`);
    }
  } finally { await a.close(); }
});

test('a sign-out sent by another site leaves the session usable, and the operator can still sign out', async () => {
  const a = await answerApp({ allRoutes: true });
  try {
    const cross = await a.inject({ method: 'POST', url: '/api/logout', headers: { cookie: a.cookie, 'sec-fetch-site': 'cross-site' } });
    assert.equal(cross.statusCode, 200);
    const still = await a.inject({ method: 'GET', url: '/api/keys', headers: { cookie: a.cookie } });
    assert.equal(still.statusCode, 200, 'a sign-out sent by another site ended the session');
    const own = await a.inject({ method: 'POST', url: '/api/logout', headers: { cookie: a.cookie, 'sec-fetch-site': 'same-origin' } });
    assert.equal(own.statusCode, 200);
    assert.ok(String(own.headers['set-cookie'] ?? '').length > 0, 'the operator could not sign out');
    const after = await a.inject({ method: 'GET', url: '/api/keys', headers: { cookie: a.cookie } });
    assert.equal(after.statusCode, 401, 'the session outlived the sign-out');
  } finally { await a.close(); }
});

test('a sign-in sent from the installation itself still works', async () => {
  const a = await answerApp({ allRoutes: true });
  try {
    const r = await a.inject({ method: 'POST', url: '/api/login', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, payload: { email: 'admin@example.com', password: 'Correct-Horse-9' } });
    assert.equal(r.statusCode, 200, r.body);
    assert.ok(String(r.headers['set-cookie'] ?? '').includes('er_session'), 'no session was set for the installation\'s own page');
  } finally { await a.close(); }
});
