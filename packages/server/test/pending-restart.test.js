// A change to any setting the AI provider screen writes shows as a pending
// restart, the settings whose value is never shown included. The names are
// found by searching the view's own source, so a setting added later joins the
// subjects on its own. No value here is a credential: each is a placeholder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { llmConfigView } from '../../../packages/server/src/services/llm-view.js';

const SOURCE = new URL('../../../packages/server/src/services/llm-view.js', import.meta.url);

/** Every setting name the provider view reads, from the view's own source. */
function settingNames() {
  const text = readFileSync(SOURCE, 'utf8');
  const names = new Set([...text.matchAll(/'((?:LLM|CF)_[A-Z0-9_]+)'/g)].map((m) => m[1]));
  return [...names].sort();
}

/** A running configuration that answers for a configured provider. */
const RUNNING = Object.freeze({
  LLM_PROVIDER: 'openai', LLM_MODEL: 'gpt-x', LLM_API_KEY: 'placeholder-one', LLM_BASE_URL: 'https://api.openai.example',
  CF_ACCOUNT_ID: 'account-one', CF_API_TOKEN: 'placeholder-one',
  LLM_FALLBACK_PROVIDER: 'anthropic', LLM_FALLBACK_MODEL: 'claude-x', LLM_FALLBACK_API_KEY: 'placeholder-one',
  LLM_FALLBACK_BASE_URL: 'https://api.anthropic.example', LLM_FALLBACK_CF_ACCOUNT_ID: 'account-one',
});

test('every setting name the provider view reads is driven here', () => {
  const names = settingNames();
  assert.ok(names.length >= 8, `${names.length} setting names in the view`);
  const absent = names.filter((n) => !(n in RUNNING));
  assert.deepEqual(absent, [], 'a setting the view reads is not driven here');
});

test('property: a changed setting shows as a pending restart, shown value or not', () => {
  const names = settingNames();
  fc.assert(fc.property(fc.constantFrom(...names), fc.constantFrom('placeholder-two', 'gpt-y', 'account-two', 'https://second.example'), (name, value) => {
    if (RUNNING[name] === value) return;
    const next = { ...RUNNING, [name]: value };
    const view = llmConfigView({ writable: true, restartable: true, next, running: { ...RUNNING } });
    assert.equal(view.pending, true, `${name} changed and no restart is pending`);
  }), { numRuns: 200 });
  const same = llmConfigView({ writable: true, restartable: true, next: { ...RUNNING }, running: { ...RUNNING } });
  assert.equal(same.pending, false, 'an unchanged configuration shows a pending restart');
});

test('no view carries the value of a setting whose value is never shown', () => {
  const next = { ...RUNNING, LLM_API_KEY: 'placeholder-two' };
  const view = llmConfigView({ writable: true, restartable: true, next, running: { ...RUNNING } });
  const text = JSON.stringify(view);
  for (const value of ['placeholder-one', 'placeholder-two']) {
    assert.ok(!text.includes(value), 'a view carries a value the console never shows');
  }
});
