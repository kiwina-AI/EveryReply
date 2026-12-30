import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planLlm } from '../src/llm-config.js';
import { t } from '../src/strings.js';
import { cfg } from './llm-fakes.js';

const backup = { LLM_FALLBACK_PROVIDER: 'anthropic', LLM_FALLBACK_MODEL: 'claude-test', LLM_FALLBACK_API_KEY: 'backup-key-value' };

test('a complete primary with an armed backup', () => {
  const p = planLlm(cfg(backup));
  assert.equal(p.error, null);
  assert.equal(p.primary.provider, 'openai');
  assert.equal(p.primary.baseUrl, 'https://api.openai.com/v1');
  assert.equal(p.backup.provider, 'anthropic');
  assert.equal(p.backup.baseUrl, 'https://api.anthropic.com');
  assert.equal(p.backup.key, 'backup-key-value');
});

test('unset provider defaults to anthropic', () => {
  assert.equal(planLlm(cfg({ LLM_PROVIDER: null })).primary.provider, 'anthropic');
});

test('a blank primary key with a backup on its own key lets the backup answer alone', () => {
  const p = planLlm(cfg({ LLM_API_KEY: null, ...backup }));
  assert.equal(p.error, null);
  assert.equal(p.primary, null);
  assert.equal(p.backup.role, 'backup');
});

test('a blank primary key without a backup is a configuration error naming the variable', () => {
  const p = planLlm(cfg({ LLM_API_KEY: null }));
  assert.equal(p.error.code, 'llm_config');
  assert.equal(p.error.message, t('api.error.llm.config.no-key'));
  const named = planLlm(cfg({ LLM_API_KEY: null, LLM_FALLBACK_PROVIDER: 'openai', LLM_FALLBACK_MODEL: 'm' }));
  assert.equal(named.error.message, t('api.error.llm.config.no-key-backup'));
});

test('no model is ever guessed', () => {
  const p = planLlm(cfg({ LLM_MODEL: null }));
  assert.equal(p.error.message, t('api.error.llm.config.no-model'));
  assert.equal(planLlm(cfg({ LLM_MODEL: '  ', ...backup })).backup.model, 'claude-test');
});

test('unknown provider, compat without base URL, cloudflare without account', () => {
  assert.equal(planLlm(cfg({ LLM_PROVIDER: null }), 'mistral').error.message, t('api.error.llm.config.unknown-provider', { name: 'mistral' }));
  assert.equal(planLlm(cfg({ LLM_PROVIDER: 'compat' })).error.message, t('api.error.llm.config.base-url'));
  assert.equal(planLlm(cfg({ LLM_PROVIDER: 'cloudflare' })).error.message, t('api.error.llm.config.cf-account'));
});

test('a keyless compat primary is complete', () => {
  const p = planLlm(cfg({ LLM_PROVIDER: 'compat', LLM_API_KEY: null, LLM_BASE_URL: 'http://192.0.2.10:8080/v1/' }));
  assert.equal(p.error, null);
  assert.equal(p.primary.baseUrl, 'http://192.0.2.10:8080/v1');
  assert.equal(p.primary.key, null);
});

test('a misnamed backup is ignored, never fatal', () => {
  const p = planLlm(cfg({ LLM_FALLBACK_PROVIDER: null, LLM_FALLBACK_MODEL: 'm', LLM_FALLBACK_API_KEY: 'k' }));
  assert.equal(p.error, null);
  assert.equal(p.backup, null);
});

test('the primary key is never handed to the backup', () => {
  const p = planLlm(cfg({ LLM_FALLBACK_PROVIDER: 'compat', LLM_FALLBACK_MODEL: 'local', LLM_FALLBACK_BASE_URL: 'http://192.0.2.5:1234/v1' }));
  assert.equal(p.backup.key, null);
  const keyless = planLlm(cfg({ LLM_FALLBACK_PROVIDER: 'openai', LLM_FALLBACK_MODEL: 'm' }));
  assert.equal(keyless.backup, null);
  assert.deepEqual(keyless.diagnosis.backup, ['key']);
});

test('CF_API_TOKEN stands in only for a cloudflare backup', () => {
  const cf = planLlm(cfg({ CF_API_TOKEN: 'cf-token-value', CF_ACCOUNT_ID: 'acct', LLM_FALLBACK_PROVIDER: 'cloudflare', LLM_FALLBACK_MODEL: '@cf/m' }));
  assert.equal(cf.backup.key, 'cf-token-value');
  assert.equal(cf.backup.account, 'acct');
  const oa = planLlm(cfg({ CF_API_TOKEN: 'cf-token-value', LLM_FALLBACK_PROVIDER: 'openai', LLM_FALLBACK_MODEL: 'm' }));
  assert.equal(oa.backup, null);
});

test('the diagnosis names each missing piece', () => {
  const p = planLlm(cfg({ LLM_PROVIDER: 'cloudflare', LLM_MODEL: null, LLM_API_KEY: null, LLM_FALLBACK_PROVIDER: 'compat' }));
  assert.deepEqual(p.diagnosis.primary, ['model', 'key', 'account']);
  assert.deepEqual(p.diagnosis.backup, ['model', 'base_url']);
});

test('every gap in the primary leaves an armed backup answering alone, with the gap still named', () => {
  const gaps = [
    { LLM_API_KEY: null },
    { LLM_MODEL: null },
    { LLM_PROVIDER: 'compat', LLM_BASE_URL: null },
    { LLM_PROVIDER: 'cloudflare', CF_ACCOUNT_ID: null },
    { LLM_PROVIDER: null, raw: 'nonesuch' },
  ];
  for (const { raw = null, ...gap } of gaps) {
    const p = planLlm(cfg({ ...backup, ...gap }), raw);
    assert.equal(p.primary, null, JSON.stringify(gap));
    assert.ok(p.backup, `no backup for ${JSON.stringify(gap)}`);
    assert.equal(p.error, null, JSON.stringify(gap));
  }
});

test('every setting the provider plan reads drops a trailing comment the same way', async () => {
  const { readFileSync } = await import('node:fs');
  const { parseSetting, settingOf } = await import('../src/config.js');
  const src = readFileSync(new URL('../src/llm-config.js', import.meta.url), 'utf8');
  const names = [...new Set([...src.matchAll(/\bc\.([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]))];
  assert.ok(names.length >= 8, names.join(','));
  for (const name of names) {
    const s = settingOf(name);
    if (!s || s.type !== 'text') continue;
    assert.equal(parseSetting(s, 'abc123 # a note').value, 'abc123', name);
  }
});

test('every text setting that is not a secret drops a trailing comment; a secret outside the provider table is taken whole', async () => {
  const { SETTINGS } = await import('../src/config-table.js');
  const { parseSetting } = await import('../src/config.js');
  const text = SETTINGS.filter((s) => s.type === 'text');
  assert.ok(text.length > 10, `${text.length} text settings`);
  for (const s of text) {
    const v = parseSetting(s, 'https://er.bakery.example # the live address').value;
    if (!s.secret || /^(LLM_|CF_)/.test(s.name)) assert.equal(v, 'https://er.bakery.example', s.name);
    else assert.equal(v, 'https://er.bakery.example # the live address', s.name);
  }
});

test('property: a Cloudflare account identifier the renderer would refuse is missing for the model too, never sent as an empty path', async () => {
  const fc = (await import('fast-check')).default;
  const { ACCOUNT } = await import('../src/render.js');
  const id = fc.oneof(fc.stringMatching(/^[A-Za-z0-9]{1,64}$/), fc.constantFrom('a-b', 'acct.1', '../x', 'a/b', 'a b', 'x'.repeat(65), '%2e'));
  fc.assert(fc.property(id, fc.boolean(), (acct, backup) => {
    const p = backup
      ? planLlm(cfg({ LLM_FALLBACK_PROVIDER: 'cloudflare', LLM_FALLBACK_MODEL: '@cf/m', LLM_FALLBACK_API_KEY: 'k', LLM_FALLBACK_CF_ACCOUNT_ID: acct }))
      : planLlm(cfg({ LLM_PROVIDER: 'cloudflare', LLM_MODEL: '@cf/m', CF_ACCOUNT_ID: acct }));
    const side = backup ? p.backup : p.primary;
    const gaps = backup ? p.diagnosis.backup : p.diagnosis.primary;
    if (ACCOUNT.test(acct)) assert.equal(side?.account, acct);
    else { assert.ok(gaps.includes('account'), acct); assert.equal(side, null); }
  }));
});
