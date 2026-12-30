// A key replaced by another key is a change the next start makes: the form says a restart is pending.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { llmConfigView } from '../src/services/llm-view.js';

const key = fc.stringMatching(/^[A-Za-z0-9_-]{8,40}$/);

test('property: pending is set exactly when any provider value or key differs', () => {
  const base = { LLM_PROVIDER: 'openai', LLM_MODEL: 'm', LLM_FALLBACK_PROVIDER: 'cloudflare', LLM_FALLBACK_MODEL: 'n', CF_ACCOUNT_ID: 'a' };
  fc.assert(fc.property(fc.constantFrom('LLM_API_KEY', 'LLM_FALLBACK_API_KEY', 'CF_API_TOKEN'), key, key, (name, a, b) => {
    const running = { ...base, LLM_API_KEY: 'k', LLM_FALLBACK_API_KEY: 'f', CF_API_TOKEN: 't', [name]: a };
    const next = { ...running, [name]: b };
    const v = llmConfigView({ writable: true, restartable: true, next, running });
    assert.equal(v.pending, a !== b);
    assert.ok(!JSON.stringify(v).includes(a) || a.length < 8);
  }));
});
