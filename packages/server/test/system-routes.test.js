// The System screen routes: installation information, the operator's price and
// the published-list lookup, the Server Address and the console restart; and
// the AI provider status.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { systemApp, as, tempDir, fakeFetch } from './helpers/system-app.js';

const get = async (a, url) => (await a.inject({ url, headers: as(a, 'read') })).json();
const post = (a, url, payload) => a.inject({ method: 'POST', url, headers: as(a, 'session'), payload });

test('/api/system discloses no runtime version, path or host detail', async () => {
  const dir = await tempDir();
  const a = await systemApp({ dir });
  try {
    const v = await get(a, '/api/system');
    assert.deepEqual(Object.keys(v).sort(), ['public_url', 'public_url_alert', 'public_url_locked', 'public_url_warn', 'pricing', 'restartable', 'storage', 'supervised_note', 'uptime_s', 'version'].sort());
    const text = JSON.stringify(v);
    assert.ok(!text.includes(process.version) && !text.includes(dir), text);
    assert.equal(v.storage, 'json');
    assert.equal(v.restartable, false);
    assert.equal(v.supervised_note, 'This server is not running under anything that would start it again.');
    assert.equal(v.public_url, '');
    assert.equal(v.public_url_alert, 'bad');
  } finally { await a.close(); }
});

test('a price of zero is a price; clearing both brings the environment price back', async () => {
  const a = await systemApp({ env: { PRICE_PER_M_INPUT: '1.5', PRICE_PER_M_OUTPUT: '6', PRICE_CURRENCY: 'eur' } });
  try {
    assert.deepEqual((await get(a, '/api/system')).pricing, { in: 1.5, out: 6, currency: 'EUR' });
    assert.deepEqual((await post(a, '/api/system/pricing', { in: 0, out: '0.5', currency: 'g-b-p' })).json(), { in: 0, out: 0.5, currency: 'GBP' });
    assert.deepEqual((await get(a, '/api/system')).pricing, { in: 0, out: 0.5, currency: 'GBP' });
    assert.deepEqual((await post(a, '/api/system/pricing', { in: ' ', out: null })).json(), { in: 1.5, out: 6, currency: 'EUR' });
    const s = await a.store.getSettings();
    assert.equal(s.price_in, undefined);
    assert.equal(s.price_out, undefined);
  } finally { await a.close(); }
});

test('the price lookup names the primary and a complete backup, and reads the list once', async () => {
  const fetchImpl = fakeFetch({ body: { 'model-a': { input_cost_per_token: 0.00000125, output_cost_per_token: 0.00001 }, broken: { input_cost_per_token: -1 } } });
  const a = await systemApp({ fetchImpl, env: { LLM_PROVIDER: 'openai', LLM_MODEL: 'Model-A', LLM_API_KEY: 'sk-example-000006',
    LLM_FALLBACK_PROVIDER: 'cloudflare', LLM_FALLBACK_MODEL: 'model-b', LLM_FALLBACK_API_KEY: 'bk-example-000002', CF_ACCOUNT_ID: 'acct',
    PRICE_SOURCE_URL: 'https://prices.example.com/list.json' } });
  try {
    const v = await get(a, '/api/system/pricing/lookup');
    assert.deepEqual(v, {
      rows: [
        { role: 'Primary', provider: 'openai', model: 'Model-A', found: true, matched: 'model-a', in: 1.25, out: 10, currency: 'USD' },
        { role: 'Backup', provider: 'cloudflare', model: 'model-b', found: false, reason: 'The published list has no entry for model-b.' },
      ],
      source: 'https://prices.example.com/list.json',
    });
    assert.equal(fetchImpl.calls.length, 1);
  } finally { await a.close(); }
  const down = await systemApp({ fetchImpl: fakeFetch({ status: 503 }), env: { LLM_MODEL: 'model-a' } });
  try {
    const row = (await get(down, '/api/system/pricing/lookup')).rows[0];
    assert.deepEqual(row, { role: 'Primary', provider: '', model: 'model-a', found: false, reason: 'The published price list could not be read just now. The price list answered 503.' });
  } finally { await down.close(); }
});

test('the Server Address: saved, normalised, written to the settings file and used at once', async () => {
  const dir = await tempDir();
  const f = join(dir, 'settings.env');
  await writeFile(f, '');
  const a = await systemApp({ dir, env: { ENV_FILE: f } });
  try {
    const r = await post(a, '/api/system/public-url', { url: '  https://er.example.com/path?q=1  ' });
    assert.deepEqual(r.json(), { public_url: 'https://er.example.com', public_url_warn: false, public_url_alert: '' });
    assert.equal(a.ctx.services.publicUrl.origin(), 'https://er.example.com');
    assert.equal(a.ctx.publicOrigin(), 'https://er.example.com', 'ctx.publicOrigin follows the save at once');
    assert.match(await readFile(f, 'utf8'), /^PUBLIC_URL=https:\/\/er\.example\.com$/m);
    const local = await post(a, '/api/system/public-url', { url: 'http://192.168.1.10:8080' });
    assert.deepEqual(local.json(), { public_url: 'http://192.168.1.10:8080', public_url_warn: true, public_url_alert: 'warn' });
    assert.deepEqual((await post(a, '/api/system/public-url', { url: 'er.example.com' })).json(), { error: 'The address must begin with http:// or https://.' });
  } finally { await a.close(); }
});

test('a configuration value changed after the save, even to a non-address, wins; an unchanged one does not', async () => {
  const dir = await tempDir();
  // A settings file that cannot be written (its folder is a file): the address is saved in the database only.
  await writeFile(join(dir, 'blocker'), '');
  const ENV_FILE = join(dir, 'blocker', '.env');
  const boot = (PUBLIC_URL) => systemApp({ dir, env: PUBLIC_URL === undefined ? { ENV_FILE } : { ENV_FILE, PUBLIC_URL } });
  let a = await boot('https://config.example.com');
  try { await post(a, '/api/system/public-url', { url: 'https://saved.example.com' }); } finally { await a.app.close(); await a.store.close(); }
  for (const [value, expected] of [['https://config.example.com', 'https://saved.example.com'], [undefined, 'https://saved.example.com'],
    ['not an address', ''], ['https://new.example.com', 'https://new.example.com']]) {
    a = await boot(value);
    try {
      assert.equal(a.ctx.publicOrigin() ?? '', expected, `boot: ${value}`);
      assert.equal((await get(a, '/api/system')).public_url, expected, String(value));
    } finally { await a.app.close(); await a.store.close(); }
  }
});

test('a locked configuration address cannot be changed from the screen', async () => {
  const a = await systemApp({ env: { PUBLIC_URL: 'https://locked.example.com', PUBLIC_URL_LOCKED: ' Yes ' } });
  try {
    const r = await post(a, '/api/system/public-url', { url: 'https://other.example.com' });
    assert.deepEqual([r.statusCode, r.json()], [409, { error: 'Locked by the configuration file' }]);
    const v = await get(a, '/api/system');
    assert.equal(v.public_url_locked, true);
    assert.equal(v.public_url, 'https://locked.example.com');
  } finally { await a.close(); }
});

test('the restart answers first, then closes the server and exits 0', async () => {
  const exits = [];
  const a = await systemApp({ env: { PROCESS_SUPERVISED: '1' }, exit: (c) => exits.push(c) });
  try {
    assert.equal((await get(a, '/api/system')).supervised_note, '');
    const r = await a.inject({ method: 'POST', url: '/api/system/restart', headers: as(a, 'session') });
    assert.deepEqual(r.json(), { ok: true, restarting: true });
    for (let i = 0; i < 50 && exits.length === 0; i++) await new Promise((res) => setTimeout(res, 20));
    assert.deepEqual(exits, [0]);
  } finally { await a.store.close(); }
});

test('the AI provider status names what is missing and never a key', async () => {
  const a = await systemApp({ env: { LLM_PROVIDER: 'cloudflare', LLM_API_KEY: 'sk-example-000007', LLM_MODEL: 'm', LLM_FALLBACK_PROVIDER: 'compat', LLM_FALLBACK_MODEL: 'b' } });
  try {
    const v = await get(a, '/api/llm');
    assert.equal(v.primary.provider, 'cloudflare');
    assert.deepEqual(v.primary.missing, ['CF_ACCOUNT_ID']);
    assert.equal(v.fallback, null);
    assert.deepEqual(v.fallback_incomplete, { intended: 'compat', missing: ['LLM_FALLBACK_BASE_URL'] });
    assert.equal(v.failovers, 0);
    assert.ok(!JSON.stringify(v).includes('sk-example'));
  } finally { await a.close(); }
});
