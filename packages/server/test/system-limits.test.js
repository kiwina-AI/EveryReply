// The Limits screen and the quota of one key: the ceiling in force and its
// source, its currency, the all-or-none save, and the ceiling in the settings
// file and on the screen writing each other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dayPeriod, monthPeriod } from '../../core/src/spend-store.js';
import { systemApp, as, tempDir } from './helpers/system-app.js';

const get = async (a, url = '/api/limits') => (await a.inject({ url, headers: as(a, 'read') })).json();
const put = (a, payload, url = '/api/limits') => a.inject({ method: 'PUT', url, headers: as(a, 'session'), payload });

test('configuring nothing gets the product ceiling; a typo or a negative keeps it; 0 removes it', async () => {
  for (const [value, spend, source] of [
    [undefined, { amount: 2, window: 'day', currency: 'USD' }, 'default'],
    ['abc', { amount: 2, window: 'day', currency: 'USD' }, 'default'],
    ['-3', { amount: 2, window: 'day', currency: 'USD' }, 'default'],
    ['   ', { amount: 2, window: 'day', currency: 'USD' }, 'default'],
    ['0', null, null],
    ['7.5', { amount: 7.5, window: 'month', currency: 'EUR' }, 'environment'],
  ]) {
    const env = value === undefined ? {} : { SPEND_LIMIT: value, SPEND_LIMIT_WINDOW: 'month', SPEND_LIMIT_CURRENCY: 'eur' };
    const a = await systemApp({ env, signIn: true });
    try {
      const v = await get(a);
      assert.deepEqual(v.spend, spend, String(value));
      assert.equal(v.spend_source, source, String(value));
    } finally { await a.close(); }
  }
});

test('the product ceiling counts in the operator price currency on both routes', async () => {
  const a = await systemApp();
  try {
    const p = await a.inject({ method: 'POST', url: '/api/system/pricing', headers: as(a, 'session'), payload: { in: '0', out: 0, currency: 'gbp' } });
    assert.deepEqual(p.json(), { in: 0, out: 0, currency: 'GBP' }, 'zero is a price');
    assert.equal((await get(a)).spend.currency, 'GBP');
    assert.equal((await get(a, '/api/quotas/global')).quota.currency, 'GBP');
  } finally { await a.close(); }
});

test('a ceiling in a currency the meter cannot count is refused on both routes', async () => {
  const a = await systemApp();
  try {
    const r = await put(a, { spend: { amount: 5, currency: 'ILS' } });
    assert.deepEqual(r.json(), { error: 'The currency must be one of USD, GBP, EUR.', field: 'spend' });
    const q = await put(a, { amount: 5, currency: 'ILS' }, '/api/quotas/global');
    assert.deepEqual(q.json(), { error: 'The currency must be one of USD, GBP, EUR.' });
    assert.equal(await a.store.getQuota('global'), null);
  } finally { await a.close(); }
});

test('PUT /api/limits applies every field or none', async () => {
  const a = await systemApp();
  try {
    const bad = await put(a, { spend: { amount: 9, window: 'month', currency: 'usd' }, questions_per_visitor: 20000 });
    assert.equal(bad.statusCode, 400);
    assert.equal(bad.json().field, 'questions_per_visitor');
    assert.equal(await a.store.getQuota('global'), null, 'the valid ceiling before the refused field is not saved');
    const ok = await put(a, { spend: { amount: 9, window: 'month', currency: 'usd' }, questions_per_visitor: '25', backup_when_spent: false });
    assert.equal(ok.statusCode, 200);
    const v = ok.json();
    assert.deepEqual(v.spend, { amount: 9, window: 'month', currency: 'USD' });
    assert.equal(v.spend_source, 'console');
    assert.equal(v.questions_per_visitor, 25);
    for (const zero of [0, '0', ' 00 ', '', null]) {
      assert.equal((await put(a, { questions_per_visitor: 25 })).statusCode, 200);
      const off = await put(a, { questions_per_visitor: zero });
      assert.equal(off.statusCode, 200, `${JSON.stringify(zero)} removes the cap`);
      assert.equal(off.json().questions_per_visitor, null, JSON.stringify(zero));
    }
    assert.equal(v.usage.period, monthPeriod(Date.now()));
    assert.equal((await put(a, { spend: null })).json().spend_source, 'default', 'deleting the stored ceiling puts the default back');
  } finally { await a.close(); }
});

test('backup_when_spent needs a complete backup, and reports what is missing', async () => {
  const a = await systemApp({ env: { LLM_FALLBACK_PROVIDER: 'openai' } });
  try {
    const v = await get(a);
    assert.equal(v.backup_available, false);
    assert.deepEqual(v.backup_missing, ['LLM_FALLBACK_MODEL', 'LLM_FALLBACK_API_KEY']);
    const r = await put(a, { backup_when_spent: true });
    assert.deepEqual(r.json(), { error: 'Configure a backup AI provider first', field: 'backup_when_spent' });
  } finally { await a.close(); }
  const b = await systemApp({ env: { LLM_FALLBACK_PROVIDER: 'openai', LLM_FALLBACK_MODEL: 'b', LLM_FALLBACK_API_KEY: 'bk-example-000001' } });
  try {
    assert.equal((await get(b)).backup_when_spent, true, 'unset means on');
    assert.equal((await put(b, { backup_when_spent: 'true' })).json().backup_when_spent, false, 'on only when exactly true');
    assert.equal((await put(b, { backup_when_spent: true })).json().backup_when_spent, true);
    assert.equal((await b.store.getSettings()).spend_backup_when_spent, 'true');
  } finally { await b.close(); }
});

test('usage is the global key in the current period of the ceiling window', async () => {
  const a = await systemApp();
  try {
    await a.store.addUsage('global', dayPeriod(Date.now()), { cost: 0.25, in: 100, out: 50, calls: 1 });
    assert.deepEqual((await get(a)).usage, { period: dayPeriod(Date.now()), cost: 0.25, in: 100, out: 50, calls: 1 });
  } finally { await a.close(); }
});

test('the global ceiling has one domain on both routes that write it: zero is refused, as on the Limits screen', async () => {
  const a = await systemApp();
  try {
    for (const [url, body] of [['/api/quotas/global', { amount: 0 }], ['/api/limits', { spend: { amount: 0, window: 'day', currency: 'USD' } }]]) {
      assert.equal((await put(a, body, url)).statusCode, 400, url);
    }
    assert.equal(await a.store.getQuota('global'), null);
  } finally { await a.close(); }
});

test('the quota of one key: zero is a ceiling, null deletes, the window defaults to day', async () => {
  const a = await systemApp();
  const key = 'tenant:3f2a9c1e-0000-4000-8000-000000000001';
  try {
    assert.deepEqual((await put(a, { amount: 0 }, `/api/quotas/${key}`)).json(), { key, quota: { amount: 0, window: 'day', currency: 'USD' } });
    const g = await get(a, `/api/quotas/${key}`);
    assert.deepEqual(g.quota, { amount: 0, window: 'day', currency: 'USD' });
    assert.deepEqual(Object.keys(g.usage), ['period', 'cost', 'in', 'out', 'calls']);
    for (const body of [{}, { window: 'month', currency: 'EUR' }]) {
      assert.equal((await put(a, body, `/api/quotas/${key}`)).statusCode, 400, `a body without an amount: ${JSON.stringify(body)}`);
      assert.deepEqual((await get(a, `/api/quotas/${key}`)).quota, { amount: 0, window: 'day', currency: 'USD' }, 'the limit is kept');
    }
    assert.deepEqual((await put(a, { amount: null }, `/api/quotas/${key}`)).json(), { key, quota: null });
    assert.equal((await get(a, `/api/quotas/${key}`)).quota, null);
  } finally { await a.close(); }
});

test('the screen ceiling and SPEND_LIMIT in the settings file write each other; the most recent wins', async () => {
  const dir = await tempDir();
  const f = join(dir, 'settings.env');
  await writeFile(f, 'SPEND_LIMIT=4\n');
  const boot = () => systemApp({ dir, env: { ENV_FILE: f } });
  let a = await boot();
  try {
    assert.equal((await get(a)).spend.amount, 4);
    await put(a, { spend: { amount: 6, window: 'month', currency: 'EUR' } });
    const text = await readFile(f, 'utf8');
    assert.match(text, /^SPEND_LIMIT=6$/m);
    assert.match(text, /^SPEND_LIMIT_WINDOW=month$/m);
    assert.match(text, /^SPEND_LIMIT_CURRENCY=EUR$/m);
  } finally { await a.app.close(); await a.store.close(); }
  a = await boot();
  try {
    assert.deepEqual((await get(a)).spend, { amount: 6, window: 'month', currency: 'EUR' }, 'the screen value survives a start');
  } finally { await a.app.close(); await a.store.close(); }
  await writeFile(f, 'SPEND_LIMIT=11\n');
  a = await boot();
  try {
    assert.deepEqual((await get(a)).spend, { amount: 11, window: 'day', currency: 'USD' }, 'a later file edit wins');
    assert.equal((await put(a, { spend: null })).json().spend_source, 'default');
    assert.equal((await readFile(f, 'utf8')).includes('SPEND_LIMIT=11'), false);
  } finally { await a.close(); }
});

test('without a settings file the screen ceiling survives a start over a platform SPEND_LIMIT', async () => {
  const dir = await tempDir();
  const env = { SPEND_LIMIT: '10' };
  let a = await systemApp({ dir, env });
  try { await put(a, { spend: { amount: 3 } }); } finally { await a.app.close(); await a.store.close(); }
  a = await systemApp({ dir, env });
  try {
    const v = await get(a);
    assert.equal(v.spend.amount, 3);
    assert.equal(v.spend_source, 'console');
  } finally { await a.close(); }
});

test('the global ceiling set through /api/quotas/global is written to the settings file like the Limits screen', async () => {
  const dir = await tempDir();
  const f = join(dir, 'settings.env');
  await writeFile(f, 'SPEND_LIMIT=4\n');
  const a = await systemApp({ dir, env: { ENV_FILE: f } });
  try {
    const r = await a.app.inject({ method: 'PUT', url: '/api/quotas/global', headers: { cookie: a.cookie, 'content-type': 'application/json' },
      payload: JSON.stringify({ amount: 7, window: 'day', currency: 'USD' }) });
    assert.equal(r.statusCode, 200);
    assert.match(await readFile(f, 'utf8'), /^SPEND_LIMIT=7$/m);
  } finally { await a.close(); }
});
