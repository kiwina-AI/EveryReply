// No answer an API key holder can read carries the user name or the password
// written into an address the installation is configured with. The routes are
// taken from the product's own route modules, every one of them, so a route
// added later joins the subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, wireServer } from '../src/server.js';
import { buildApp } from '../src/http/app.js';
import { loadRouteModules } from '../src/http/routes.js';
import { mintSetupToken } from '../src/auth/setup-token.js';

const quiet = { warn() {}, info() {}, error() {}, debug() {} };
const PW = 'Correct-Horse-9';
const USER = 'svcreader';
// Built at run time: a literal of this shape reads as a credential to a scanner.
const SECRET = ['hunter', 'two', 'pass', String(7 * 6)].join('-');

// Every setting whose value is an address the installation is configured with,
// each given a user name and a password for this case.
const ADDRESSES = {
  LLM_BASE_URL: `https://${USER}:${SECRET}@llm.bakery.example/v1`,
  LLM_FALLBACK_BASE_URL: `https://${USER}:${SECRET}@llm2.bakery.example/v1`,
  PRICE_SOURCE_URL: `https://${USER}:${SECRET}@prices.bakery.example/list.json`,
};

// A route whose path names a stored file this case does not create, with the
// reason it is left out: each answers the bytes of a file an operator uploaded,
// and no configured address is read on the way.
const NOT_FILLED = {
  '/api/tenants/:id/attachments/:cid': 'the file attached to one conversation turn',
  '/api/tenants/:id/docs/:docId/file': 'the bytes of one uploaded document',
  '/api/tenants/:id/docs/:docId/text': 'the text read out of one uploaded document',
};

async function freshApp() {
  const dir = await mkdtemp(join(tmpdir(), 'er-views-'));
  const ctx = await createContext({
    NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'silent',
    JSON_STORE_PATH: join(dir, 'store.json'), UPLOAD_DIR: join(dir, 'uploads'),
    LLM_PROVIDER: 'compat', LLM_MODEL: 'm', LLM_API_KEY: 'k'.repeat(20),
    LLM_FALLBACK_PROVIDER: 'compat', LLM_FALLBACK_MODEL: 'm2', LLM_FALLBACK_API_KEY: 'k2'.repeat(10),
    ...ADDRESSES,
  }, { logger: quiet });
  const app = await buildApp(ctx);
  const wired = await wireServer(ctx, app);
  const inject = (x) => app.inject(x);
  const s = await inject({ method: 'POST', url: '/api/setup', payload: { token: await mintSetupToken(ctx.store, 60_000), email: 'admin@example.com', password: PW } });
  const cookie = String(s.headers['set-cookie'] ?? '').split(';')[0];
  const mk = async (scope) => (await inject({ method: 'POST', url: '/api/keys', headers: { cookie }, payload: { name: scope, scope } })).json().key;
  const keys = { full: await mk('full'), read: await mk('read') };
  const site = await inject({ method: 'POST', url: '/api/tenants', headers: { cookie }, payload: { site_url: 'shop.example.com' } });
  return {
    ctx, inject, cookie, keys, siteId: site.statusCode === 200 ? site.json().id : null,
    close: async () => { await wired.close(); await ctx.store.close(); await rm(dir, { recursive: true, force: true }); },
  };
}

/** Every route of every module the product mounts. */
async function allRoutes(ctx) {
  const mods = await loadRouteModules();
  const out = [];
  for (const { name, mod } of mods) for (const r of mod.routes(ctx)) out.push({ module: name, ...r });
  return out;
}

test('the settings this case gives credentials to are every address setting the views read', async () => {
  const { SETTINGS } = await import('../../core/src/config-table.js');
  const named = SETTINGS.filter((s) => /_URL$/.test(s.name) && s.name !== 'PUBLIC_URL' && s.name !== 'DATABASE_URL').map((s) => s.name).sort();
  assert.deepEqual(named, Object.keys(ADDRESSES).sort(), `the address settings of the table are ${named.join(', ')}`);
});

test('no answer an API key holder can read carries the user name or the password of a configured address', async () => {
  const a = await freshApp();
  try {
    const routes = await allRoutes(a.ctx);
    const gets = routes.filter((r) => r.method === 'GET' && r.access !== 'public');
    assert.ok(gets.length >= 10, `${gets.length} routes an API key may reach`);
    let answered = 0;
    let withHost = 0;
    const unfilled = [];
    for (const r of gets) {
      const url = r.url
        .replace(':id', a.siteId ?? 'none')
        .replace(':key', 'global')
        .replace(':provider', 'openai');
      if (url.includes(':')) { unfilled.push(r.url); continue; }
      for (const scope of ['read', 'full']) {
        const res = await a.inject({ url, headers: { authorization: `Bearer ${a.keys[scope]}` } });
        if (res.statusCode === 200) answered += 1;
        assert.equal(res.body.includes(SECRET), false, `${scope} ${url} carries the password: ${res.body.slice(0, 200)}`);
        assert.equal(res.body.includes(`${USER}:`), false, `${scope} ${url} carries the user name: ${res.body.slice(0, 200)}`);
        if (res.body.includes('llm.bakery.example') || res.body.includes('prices.bakery.example')) withHost += 1;
      }
    }
    assert.deepEqual(unfilled.filter((u) => !(u in NOT_FILLED)), [], 'a route has a path this case cannot fill');
    assert.ok(answered >= 10, `${answered} answers of 200 were read`);
    assert.ok(withHost >= 1, 'no answer carried a configured address at all');
  } finally { await a.close(); }
});

test('the signed-in administrator, who edits the addresses, still reads them whole', async () => {
  const a = await freshApp();
  try {
    const res = await a.inject({ url: '/api/llm/config', headers: { cookie: a.cookie } });
    assert.equal(res.statusCode, 200, res.body);
    assert.ok(res.body.includes(SECRET), 'the administrator can no longer read the address written in the settings');
  } finally { await a.close(); }
});

test('the rule that takes credentials out of a shown address has one definition, used by every stripper', async () => {
  const { sourceFiles, hits } = await import('./helpers/source.js');
  const files = sourceFiles();
  // Found by search: every place that empties the user name of an address.
  const emptying = hits(files, /\.username = ''/);
  assert.ok(emptying.length >= 1, 'no place takes a user name out of an address');
  const inServer = emptying.filter((h) => h.startsWith('packages/server/'));
  assert.deepEqual(inServer.map((h) => h.split(':')[0]), ['packages/server/src/services/pricing.js'],
    'the server takes a user name out of an address in more than one place');
  // Every module that hides an address from a caller uses that one rule.
  const strippers = [...new Set(hits(files, /withoutUrlCredentials|shownAddress/).map((h) => h.split(':')[0]))].sort();
  assert.ok(strippers.length >= 2, `modules hiding an address: ${strippers.join(', ')}`);
  for (const path of strippers) {
    const text = files.find((f) => f.path === path)?.text ?? '';
    assert.ok(/shownAddress/.test(text), `${path} hides an address without the one rule`);
  }
});

test('property: an address under any name, at any depth of the provider view, loses its user name and password', async () => {
  const fc = (await import('fast-check')).default;
  const { withoutUrlCredentials } = await import('../src/routes/llm.js');
  const name = fc.stringMatching(/^[a-z_]{1,12}$/);
  const address = fc.constantFrom(`https://${USER}:${SECRET}@llm.bakery.example/v1`, `http://${USER}:${SECRET}@10.0.0.5:8080/`, `//${USER}:${SECRET}@prices.bakery.example/`);
  const view = fc.letrec((tie) => ({
    node: fc.oneof({ depthSize: 'small' }, address, fc.constant('plain text'), fc.integer(), fc.array(tie('node'), { maxLength: 3 }), fc.dictionary(name, tie('node'), { maxKeys: 3 })),
  })).node;
  fc.assert(fc.property(fc.dictionary(name, view, { maxKeys: 4 }), (v) => {
    const out = JSON.stringify(withoutUrlCredentials(v));
    assert.ok(!out.includes(SECRET) && !out.includes(`${USER}:`), out);
  }), { numRuns: 300 });
});
