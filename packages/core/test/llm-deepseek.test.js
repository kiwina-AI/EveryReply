import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTERS } from '../src/llm-providers.js';
import { planLlm, PROVIDERS } from '../src/llm-config.js';
import { SETTINGS } from '../src/config-table.js';
import { stubFetch, reply } from './llm-fakes.js';

test('DeepSeek is a provider the configuration accepts, primary and backup alike', () => {
  for (const name of ['LLM_PROVIDER', 'LLM_FALLBACK_PROVIDER']) {
    assert.ok(SETTINGS.find((s) => s.name === name).values.includes('deepseek'), name);
  }
  assert.ok(PROVIDERS.includes('deepseek'));
  for (const p of PROVIDERS) assert.equal(typeof ADAPTERS[p], 'function', p);
});

test('DeepSeek answers through its own endpoint with the key it was given', async () => {
  const plan = planLlm(Object.freeze({ LLM_PROVIDER: 'deepseek', LLM_MODEL: 'deepseek-chat', LLM_API_KEY: 'the-key' }));
  assert.equal(plan.error, null);
  assert.equal(plan.primary.baseUrl, 'https://api.deepseek.com');
  const f = stubFetch(() => reply(200, { choices: [{ message: { content: 'Hello' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }));
  const r = await ADAPTERS.deepseek(f, plan.primary, { system: 'S', user: 'U' }, AbortSignal.timeout(5000));
  assert.equal(f.calls[0].url, 'https://api.deepseek.com/chat/completions');
  assert.equal(f.calls[0].init.headers.authorization, 'Bearer the-key');
  assert.equal(f.calls[0].body.model, 'deepseek-chat');
  assert.equal(r.text, 'Hello');
});

test('DeepSeek without a key is a gap the console names', () => {
  const plan = planLlm(Object.freeze({ LLM_PROVIDER: 'deepseek', LLM_MODEL: 'deepseek-chat' }));
  assert.ok(plan.diagnosis.primary.includes('key'));
});
