// A settings value the provider plan reads is read through one rule: a trailing
// comment removed and the value trimmed. The subjects are the setting names the plan reads,
// taken from the plan's own source, so a setting added to it is covered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { planLlm } from '../../core/src/llm-config.js';
import { readConfig } from '../../core/src/config.js';
import { SETTINGS } from '../../core/src/config-table.js';

const PLAN_SOURCE = readFileSync(new URL('../../core/src/llm-config.js', import.meta.url), 'utf8');

/** Every setting name the plan reads, from the plan's own source. */
const PLAN_READS = [...new Set([...PLAN_SOURCE.matchAll(/\bc\.([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]))].sort();

const PRIMARY = Object.freeze({
  LLM_PROVIDER: 'compat', LLM_MODEL: 'm', LLM_API_KEY: 'k'.repeat(20), LLM_BASE_URL: 'https://llm.example.com/v1',
});
/** A configuration in which the named setting is one the plan reads. */
function baseFor(name) {
  if (name === 'CF_API_TOKEN') {
    return { ...PRIMARY, LLM_FALLBACK_PROVIDER: 'cloudflare', LLM_FALLBACK_MODEL: 'm2', LLM_FALLBACK_CF_ACCOUNT_ID: 'acc' };
  }
  if (name === 'CF_ACCOUNT_ID') return { LLM_PROVIDER: 'cloudflare', LLM_MODEL: 'm', LLM_API_KEY: 'k'.repeat(20) };
  if (name === 'LLM_FALLBACK_CF_ACCOUNT_ID') {
    // The account of a Cloudflare backup, which the plan reads only for that provider.
    return { ...PRIMARY, LLM_FALLBACK_PROVIDER: 'cloudflare', LLM_FALLBACK_MODEL: 'm2', LLM_FALLBACK_API_KEY: 'k2'.repeat(10) };
  }
  if (name.startsWith('LLM_FALLBACK_')) {
    return { ...PRIMARY, LLM_FALLBACK_PROVIDER: 'compat', LLM_FALLBACK_MODEL: 'm2',
      LLM_FALLBACK_API_KEY: 'k2'.repeat(10), LLM_FALLBACK_BASE_URL: 'https://backup.example.com/v1' };
  }
  return { ...PRIMARY };
}

const planOf = (env) => {
  const r = readConfig(env);
  return JSON.stringify(planLlm(r.config ?? r));
};

const valueFor = (name, n = 1) => (name.includes('PROVIDER') ? (n === 1 ? 'compat' : 'openai')
  : name.includes('BASE_URL') ? `https://x${n}.example/v1`
    : name.includes('MODEL') ? `model-${n}` : `v${n}`.repeat(10));

test('the plan names settings to read', () => {
  assert.ok(PLAN_READS.length > 8, `the plan reads ${JSON.stringify(PLAN_READS)}`);
  assert.ok(PLAN_READS.includes('LLM_PROVIDER'), 'the plan no longer reads the provider by that name');
  for (const name of PLAN_READS) {
    assert.ok(SETTINGS.some((s) => s.name === name), `${name}: the plan reads a setting the table does not have`);
  }
});

test('every setting the plan reads is read in a configuration where it matters', () => {
  const inert = [];
  for (const name of PLAN_READS) {
    const base = baseFor(name);
    if (planOf({ ...base, [name]: valueFor(name, 1) }) === planOf({ ...base, [name]: valueFor(name, 2) })) inert.push(name);
  }
  assert.deepEqual(inert, [], 'a setting is driven in a configuration where its value changes nothing');
});

test('property: a trailing comment on any setting the plan reads changes nothing', () => {
  fc.assert(fc.property(fc.constantFrom(...PLAN_READS), fc.stringMatching(/^[a-z ]{1,20}$/), (name, note) => {
    const base = baseFor(name);
    const value = valueFor(name);
    const clean = planOf({ ...base, [name]: value });
    const noted = planOf({ ...base, [name]: `${value} # ${note}` });
    assert.equal(noted, clean, `${name}: the plan changes when the value carries a comment`);
  }), { numRuns: 300 });
});

test('every setting the plan reads drops a trailing comment, each one driven', () => {
  const kept = [];
  for (const name of PLAN_READS) {
    const base = baseFor(name);
    const value = valueFor(name);
    if (planOf({ ...base, [name]: `${value} # a note` }) !== planOf({ ...base, [name]: value })) kept.push(name);
  }
  assert.deepEqual(kept, []);
});

test('every text setting outside the plan that is not a secret drops a trailing comment too', () => {
  const TEXTUAL = SETTINGS.filter((s) => s.type === 'text' && !s.secret).map((s) => s.name);
  assert.ok(TEXTUAL.length > 10, `${TEXTUAL.length} text settings in the table`);
  const keeps = TEXTUAL.filter((name) => {
    const value = name.includes('URL') || name.includes('DISCOVERY') ? 'https://x.example/' : 'value-of-some-length';
    const read = (v) => { const r = readConfig({ [name]: v }); return String((r.config ?? r)[name]); };
    return read(`${value} # a note`) !== read(value);
  });
  assert.deepEqual(keeps, [], 'a setting keeps a comment');
});

