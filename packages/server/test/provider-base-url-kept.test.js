// Saving the provider form keeps a server address configured for the provider it was set for,
// and never hands an address set for one provider to another.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planSave } from '../src/services/llm-form.js';
import { PROVIDERS } from '../../core/src/llm-config.js';

const PROXY = 'https://proxy.example/v1';
const SENT_URL = 'https://compat.example/v1';
const NAMES = { primary: ['LLM_PROVIDER', 'LLM_MODEL', 'LLM_API_KEY', 'LLM_BASE_URL'], backup: ['LLM_FALLBACK_PROVIDER', 'LLM_FALLBACK_MODEL', 'LLM_FALLBACK_API_KEY', 'LLM_FALLBACK_BASE_URL'] };

function stored(side, provider) {
  const [pn, mn, kn, un] = NAMES[side];
  const env = { LLM_PROVIDER: 'openai', LLM_MODEL: 'm', LLM_API_KEY: 'k', CF_ACCOUNT_ID: 'a', LLM_FALLBACK_CF_ACCOUNT_ID: 'a' };
  Object.assign(env, { [pn]: provider, [mn]: 'm', [kn]: 'k', [un]: PROXY });
  return env;
}

function sent(provider) {
  return { provider, model: 'm', base_url: provider === 'compat' ? SENT_URL : '', cf_account_id: 'a', api_key: 'new-key', keep_key: false, enabled: true };
}

test('a save writes the sent address for compat, keeps the stored address for the same provider, and clears an address set for another provider', () => {
  assert.ok(PROVIDERS.length >= 5);
  let checked = 0;
  for (const side of ['primary', 'backup']) {
    const url = NAMES[side][3];
    for (const before of PROVIDERS) {
      for (const after of PROVIDERS) {
        const next = stored(side, before);
        const body = side === 'primary'
          ? { primary: sent(after) }
          : { primary: { ...sent('openai'), api_key: '', keep_key: true }, backup: sent(after) };
        const r = planSave(body, next);
        assert.equal(r.ok, true, `${side} ${before} -> ${after}: ${JSON.stringify(r.errors)}`);
        const written = Object.hasOwn(r.values, url) ? r.values[url] : PROXY;
        const want = after === 'compat' ? SENT_URL : after === before ? PROXY : '';
        assert.equal(written, want, `${side} ${before} -> ${after}`);
        checked++;
      }
    }
  }
  assert.equal(checked, 2 * PROVIDERS.length ** 2);
});
