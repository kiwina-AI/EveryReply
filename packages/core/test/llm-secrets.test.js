// class-wide case: every provider adapter (enumerated from ADAPTERS, not a
// hand list) fails with a key specimen of every vendor shape in its message, and
// the specimen appears in no returned value, error, status readout or log line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTERS } from '../src/llm-providers.js';
import { createLlm } from '../src/llm.js';
import { planLlm } from '../src/llm-config.js';
import { stubFetch, reply, cfg, specimens, secretPart } from './llm-fakes.js';

/** Configuration making `provider` the primary and compat the backup. */
function configFor(provider) {
  return cfg({
    LLM_PROVIDER: provider, LLM_MODEL: 'm', LLM_API_KEY: 'primary-key-value',
    LLM_BASE_URL: provider === 'compat' ? 'https://primary.example.com/v1' : null,
    CF_ACCOUNT_ID: 'acct',
    LLM_FALLBACK_PROVIDER: 'compat', LLM_FALLBACK_MODEL: 'b', LLM_FALLBACK_BASE_URL: 'https://backup.example.com/v1',
  });
}

/** Ways a provider can fail carrying text. */
const FAILURES = {
  status401: (s) => reply(401, { error: { message: `Incorrect API key provided: ${s}` } }),
  status400: (s) => reply(400, `invalid request, key ${s}`),
  status500: (s) => reply(500, `<pre>${s}</pre>`),
  thrown: (s) => { throw new Error(`connect failed with header ${s}`); },
  notJson: (s) => new Response(`proxy says ${s}`, { status: 200 }),
};

const MODEL_REPLIES = {
  anthropic: (s) => reply(200, { content: [{ type: 'text', text: `no json here ${s}` }], stop_reason: 'end_turn' }),
  openai: (s) => reply(200, { output_text: `no json here ${s}` }),
  compat: (s) => reply(200, { choices: [{ message: { content: `no json here ${s}` } }] }),
  cloudflare: (s) => reply(200, { success: false, errors: [{ message: `declined for ${s}` }] }),
};

function scan(haystack, needle, where) {
  assert.ok(!haystack.includes(needle), `specimen found in ${where}`);
}

for (const provider of Object.keys(ADAPTERS)) {
  for (const [shape, spec] of Object.entries(specimens())) {
    const needle = secretPart(spec);
    const variants = { ...FAILURES, modelReply: MODEL_REPLIES[provider] };
    test(` ${provider}: ${shape} specimen leaks nowhere`, async () => {
      for (const [how, fail] of Object.entries(variants)) {
        for (const backupFails of [false, true]) {
          const logs = [];
          const log = { warn: (o) => logs.push(JSON.stringify(o)), error: (o) => logs.push(JSON.stringify(o)) };
          const f = stubFetch((u) => {
            if (u.startsWith('https://backup.example.com')) return backupFails ? reply(503, `backup down ${spec}`) : reply(200, { choices: [{ message: { content: '{"answer":"ok"}' } }] });
            return fail(spec);
          });
          const llm = createLlm({ plan: planLlm(configFor(provider)), fetch: f, log });
          let out = '';
          try {
            const r = await llm.complete({ system: 'S', user: 'U', kind: 'pick', schema: { type: 'object' } });
            out = JSON.stringify(r);
          } catch (e) {
            out = [String(e), e.message, e.reason, JSON.stringify(e), e.primary && e.primary.message, e.primary && e.primary.reason, e.stack].join('\n');
          }
          const where = `${provider}/${how}/backupFails=${backupFails}`;
          scan(out, needle, `${where} result or error`);
          scan(JSON.stringify(llm.status.snapshot()), needle, `${where} status`);
          scan(logs.join('\n'), needle, `${where} log`);
        }
      }
    });
  }
}
