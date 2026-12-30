// One table of malformed inputs over every installation-wide write: bad
// types, blanks, spaces, prototype keys, out-of-range figures and units. Each
// is refused with a 4xx and changes nothing: settings, secrets, quotas and the
// settings file are compared before and after.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import fc from 'fast-check';
import { systemApp, as, tempDir, SYSTEM_MODULES } from './helpers/system-app.js';

const BAD_SCALARS = [5, -1, true, [], {}, '', '   ', '5mb', 'abc', null];

/** Malformed bodies per route; every entry must be refused and write nothing. */
const TABLE = {
  'PUT /api/limits': [
    ...BAD_SCALARS.filter((v) => v !== null).map((spend) => ({ spend })),
    { spend: { amount: '5' } }, { spend: { amount: 0 } }, { spend: { amount: -1 } }, { spend: { amount: 1e10 } },
    { spend: { amount: '5mb' } }, { spend: { amount: 5, currency: 'ILS' } }, { spend: { amount: 5, currency: 7 } },
    ...[-1, 1.5, 10001, '5mb', 'abc', true, [], {}, '1e3', ' -4 '].map((q) => ({ questions_per_visitor: q })),
    { backup_when_spent: true },
    { spend: { amount: 5 }, questions_per_visitor: 'many' },
    { questions_per_visitor: 5, backup_when_spent: true },
    [],
  ],
  'PUT /api/quotas/:key': [
    ...[-1, '5', 1e10, true, [], {}, '5mb', '  '].map((amount) => ({ amount })),
    { amount: 5, window: 'week' }, { amount: 5, window: 5 }, { amount: 5, currency: 'ILS' }, { amount: 5, currency: 5 }, { amount: 5, currency: 'US' },
  ],
  'POST /api/system/pricing': [
    { in: 1 }, { out: 1 }, { in: -1, out: 1 }, { in: '5mb', out: 1 }, { in: 10000, out: 1 }, { in: true, out: 1 },
    { in: [], out: 1 }, { in: 1, out: 1, currency: 'ILS' }, { in: 1, out: 1, currency: 5 }, { in: '  ', out: 2 }, { in: '', out: '', currency: 'ILS' },
  ],
  'POST /api/system/public-url': [
    ...['ftp://example.com', '', '   ', 'example.com', 5, [], null, 'javascript:alert(1)', 'http://'].map((url) => ({ url })), {},
  ],
  'PUT /api/turnstile': [
    { site_key: 'a b' }, { site_key: 5 }, { site_key: [] }, { secret: 'a b' }, { secret: 5 }, { secret: {} },
    ...[0, 1441, 1.5, '5mb', true, -1, '', '  ', null].map((ttl_minutes) => ({ ttl_minutes })),
    { enabled: true }, { enabled: true, site_key: 'k' }, { site_key: 'good', ttl_minutes: 0 },
    ...['true', 1, 0, 'false', null, []].map((enabled) => ({ enabled })),
  ],
  'POST /api/llm/config': [
    { primary: 'x' }, { primary: 5 }, { primary: {} }, { primary: { provider: 'nope', model: 'm', api_key: 'k' } },
    { primary: { provider: 'openai', api_key: 'k' } }, { primary: { provider: 'compat', model: 'm', base_url: 'ftp://x.example.com' } },
    { primary: { provider: 'openai', model: 'm' } }, { primary: { provider: 'cloudflare', model: 'm', api_key: 'k' } },
    { primary: { provider: 'openai', model: '  ', api_key: 'k' } },
    { primary: { provider: 'openai', model: 'm', api_key: 'k' }, backup: { provider: 'openai', model: 'b' } },
    { primary: { provider: 'openai', model: 'm', api_key: 'k' }, backup: { provider: 5, model: 'b', api_key: 'k' } },
    { primary: { provider: 'openai', model: 'line\nbreak', api_key: 'k' } },
    { primary: { provider: 'openai', model: `a'b"c\`d`, api_key: 'k' } },
  ],
  'POST /api/turnstile/test': [{}, { token: 'x' }],
};

async function snapshot(a, envFile) {
  return JSON.stringify({
    settings: await a.store.getSettings(),
    quotas: await a.store.listQuotas(),
    secret: await a.store.getSecret('turnstile_secret'),
    file: await readFile(envFile, 'utf8'),
  });
}

test('every installation-wide write appears in the malformed-input table', async () => {
  const a = await systemApp({ signIn: false });
  try {
    const writes = Object.values(SYSTEM_MODULES).flatMap((m) => m.routes(a.ctx))
      .filter((r) => r.method !== 'GET' && r.access === 'auth' && r.url !== '/api/system/restart' && r.url !== '/api/turnstile/fault')
      .map((r) => `${r.method} ${r.url}`);
    for (const w of writes) assert.ok(TABLE[w], `no malformed inputs for ${w}`);
  } finally { await a.close(); }
});

test('malformed inputs answer 4xx and write nothing', async () => {
  const dir = await tempDir();
  const envFile = join(dir, 'settings.env');
  await writeFile(envFile, '# settings\nLLM_PROVIDER=openai\n', { mode: 0o600 });
  const a = await systemApp({ dir, env: { ENV_FILE: envFile } });
  try {
    for (const [route, bodies] of Object.entries(TABLE)) {
      const [method, url] = route.split(' ');
      for (const body of bodies) {
        const before = await snapshot(a, envFile);
        const r = await a.inject({ method, url: url.replace(':key', 'global'), headers: as(a, 'session'), payload: body });
        const label = `${route} ${JSON.stringify(body)}`;
        // A value the settings file cannot hold refuses the save with 500.
        const fileRefusal = route === 'POST /api/llm/config' && /[\n`]/.test(body.primary?.model ?? '');
        assert.equal(Math.floor(r.statusCode / 100), fileRefusal ? 5 : 4, `${label} answered ${r.statusCode}`);
        assert.equal(await snapshot(a, envFile), before, `${label} wrote`);
      }
    }
  } finally { await a.close(); }
});

test('prototype keys are dropped at parse and change nothing', async () => {
  const a = await systemApp();
  try {
    for (const [method, url] of [['PUT', '/api/limits'], ['PUT', '/api/turnstile'], ['POST', '/api/system/pricing']]) {
      const before = JSON.stringify(await a.store.getSettings());
      const r = await a.inject({ method, url, headers: { ...as(a, 'session'), 'content-type': 'application/json' },
        payload: '{"__proto__":{"spend":null,"enabled":true},"constructor":{"prototype":{"x":1}}}' });
      assert.ok(r.statusCode < 500, `${method} ${url} ${r.statusCode}`);
      if (url !== '/api/system/pricing') assert.equal(JSON.stringify(await a.store.getSettings()), before, url);
      assert.equal(({}).spend, undefined);
    }
  } finally { await a.close(); }
});

test('bad quota keys are refused on read and write', async () => {
  const a = await systemApp();
  try {
    for (const key of ['Global', 'a%20b', 'abcdefghijklmnopqrstu', 'x:', ':x', 'x:a%2Fb', 'x::y']) {
      for (const method of ['GET', 'PUT']) {
        const r = await a.inject({ method, url: `/api/quotas/${key}`, headers: as(a, 'session'), payload: method === 'PUT' ? { amount: 1 } : undefined });
        assert.equal(r.statusCode, 400, `${method} ${key}`);
      }
    }
    assert.deepEqual(Object.keys(await a.store.listQuotas()), []);
  } finally { await a.close(); }
});

test('the visitor cap reads a typed figure as that figure, and nothing typed as nothing', async () => {
  const a = await systemApp();
  try {
    await fc.assert(fc.asyncProperty(fc.oneof(fc.integer({ min: -5, max: 10_010 }), fc.string({ maxLength: 6 }), fc.constantFrom(' ', '\t', '07', ' 12 ')), async (q) => {
      await a.store.patchSettings({ visitor_questions_per_day: '42' });
      const r = await a.inject({ method: 'PUT', url: '/api/limits', headers: as(a, 'session'), payload: { questions_per_visitor: q } });
      const text = typeof q === 'string' ? q.trim() : null;
      const n = typeof q === 'number' ? q : text !== null && /^\d+$/.test(text) ? Number(text) : NaN;
      const blank = n === 0 || text === '';
      if (blank) assert.equal(r.json().questions_per_visitor, null);
      else if (Number.isInteger(n) && n >= 1 && n <= 10_000) assert.equal(r.json().questions_per_visitor, n);
      else {
        assert.equal(r.statusCode, 400);
        assert.equal((await a.store.getSettings()).visitor_questions_per_day, '42');
      }
    }), { numRuns: 120 });
  } finally { await a.close(); }
});
