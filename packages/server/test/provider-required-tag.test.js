// The "Required" tag beside the primary provider settings shows only while the
// primary side lacks a setting the form requires.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './helpers/browser-modules.js';

const { draftFrom, validateDraft } = await import('../ui/console/screens/provider-rules.js');

const PROVIDERS = ['openai', 'anthropic', 'deepseek', 'cloudflare', 'compat'];
const primaryGaps = (cfg) => Object.keys(validateDraft(draftFrom(cfg), PROVIDERS, (k) => k)).filter((k) => k.startsWith('primary.'));
const side = (o) => ({ provider: '', model: '', base_url: '', cf_account_id: '', key_set: false, ...o });

test('the tag is drawn only when the primary side has a gap', () => {
  const src = readFileSync(new URL('../ui/console/screens/provider.js', import.meta.url), 'utf8');
  const at = src.indexOf("t('console.ai-provider.form.primary.required-tag')");
  assert.ok(at > 0, 'the tag was not found');
  assert.match(src.slice(Math.max(0, at - 400), at), /Object\.keys\(validate\(st\.fd\)\)\.some\(\(k\) => k\.startsWith\('primary\.'\)\) \?/);
});

test('a primary side with its provider, model and key set has no gap; any missing one is a gap', () => {
  const full = side({ provider: 'openai', model: 'gpt', key_set: true });
  assert.deepEqual(primaryGaps({ primary: full, backup: side({ enabled: false }) }), []);
  for (const gap of [{ provider: '' }, { model: '' }, { key_set: false }]) {
    assert.ok(primaryGaps({ primary: { ...full, ...gap }, backup: side({ enabled: false }) }).length > 0, JSON.stringify(gap));
  }
});
