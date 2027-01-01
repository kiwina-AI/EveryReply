// The AI provider dot in the sidebar: red when the installation cannot answer a question at
// all, amber only when it can answer and something lesser is missing. The colour is read
// from one fact the server states, never re-derived from the pieces of the provider form.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import '../../../packages/server/test/helpers/browser-modules.js';
import { answerApp } from '../../../packages/server/test/helpers/answer-app.js';
import { planLlm } from '../../../packages/core/src/llm-config.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const KEY = ['sk', 'test', '0000000000000000'].join('-');

// The console reads its strings over the network at import; in Node the same address is the file.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const name = String(url);
  if (!name.startsWith('file:')) return realFetch(url, init);
  const asked = fileURLToPath(new URL(name));
  const path = asked.endsWith('strings.json') ? join(ROOT, 'packages/core/strings.json') : asked;
  return new Response(await readFile(path), { status: 200, headers: { 'content-type': 'application/json' } });
};
const { navDot, modelChip } = await import('../../../packages/server/ui/console/shell/readouts.js');
globalThis.fetch = realFetch;

/** The fact that decides the colour: a question can reach a model at all. */
const canAnswer = (config, raw) => {
  const plan = planLlm(config, raw || null);
  return Boolean(plan.primary || plan.backup);
};

async function look(env) {
  const app = await answerApp({ allRoutes: true, env });
  try {
    const r = await app.inject({ method: 'GET', url: '/api/llm', headers: { cookie: app.cookie } });
    assert.equal(r.statusCode, 200, 'the provider readout can be read');
    const llm = r.json();
    const st = { llm, screens: {}, sites: [], current: null };
    return { llm, dot: navDot(st, 'provider'), chip: modelChip(st)?.cls, answers: canAnswer(app.ctx.config, env.LLM_PROVIDER) };
  } finally { await app.close(); }
}

const ENVS = [
  ['nothing set', {}],
  ['a key and nothing else', { LLM_API_KEY: KEY }],
  ['a key and a model, no provider named', { LLM_API_KEY: KEY, LLM_MODEL: 'claude-opus-5-5' }],
  ['a provider named without its key', { LLM_PROVIDER: 'anthropic', LLM_MODEL: 'claude-opus-5-5' }],
  ['an OpenAI-compatible server without its address', { LLM_PROVIDER: 'compat', LLM_MODEL: 'stub-model' }],
  ['an OpenAI-compatible server complete', { LLM_PROVIDER: 'compat', LLM_MODEL: 'stub-model', LLM_BASE_URL: 'https://llm.example.com/v1' }],
  ['Cloudflare without its account', { LLM_PROVIDER: 'cloudflare', LLM_MODEL: 'm', LLM_API_KEY: KEY }],
  ['a complete provider with no backup', { LLM_PROVIDER: 'anthropic', LLM_MODEL: 'claude-opus-5-5', LLM_API_KEY: KEY }],
  ['a complete provider and a complete backup', { LLM_PROVIDER: 'anthropic', LLM_MODEL: 'claude-opus-5-5', LLM_API_KEY: KEY, LLM_FALLBACK_PROVIDER: 'openai', LLM_FALLBACK_MODEL: 'gpt-4o-mini', LLM_FALLBACK_API_KEY: KEY }],
  ['a primary without its key and a complete backup', { LLM_PROVIDER: 'anthropic', LLM_MODEL: 'claude-opus-5-5', LLM_FALLBACK_PROVIDER: 'openai', LLM_FALLBACK_MODEL: 'gpt-4o-mini', LLM_FALLBACK_API_KEY: KEY }],
  ['no primary, a complete backup alone', { LLM_FALLBACK_PROVIDER: 'openai', LLM_FALLBACK_MODEL: 'gpt-4o-mini', LLM_FALLBACK_API_KEY: KEY }],
];

test('the dot is red whenever no question can be answered', async () => {
  const seen = { 'dot bad': 0, dot: 0, '': 0 };
  for (const [name, env] of ENVS) {
    const { dot, answers } = await look(env);
    seen[dot] = (seen[dot] ?? 0) + 1;
    if (!answers) assert.equal(dot, 'dot bad', `${name}: no question can be answered and the dot is ${JSON.stringify(dot)}`);
    else assert.notEqual(dot, 'dot bad', `${name}: a question can be answered and the dot is red`);
  }
  assert.ok(seen['dot bad'] > 0 && seen.dot > 0, 'both colours are reachable');
});

test('the readout states whether a question can be answered', async () => {
  const { llm } = await look({ LLM_API_KEY: KEY });
  assert.equal(typeof llm.answers_possible, 'boolean', 'the provider readout must state whether a question can be answered');
});

test('over every shape of the provider form, red means no answer is possible', async () => {
  const shapes = fc.record({
    LLM_PROVIDER: fc.constantFrom('', 'anthropic', 'openai', 'deepseek', 'cloudflare', 'compat'),
    LLM_MODEL: fc.constantFrom('', 'claude-opus-5-5'),
    LLM_API_KEY: fc.constantFrom('', KEY),
    LLM_BASE_URL: fc.constantFrom('', 'https://llm.example.com/v1'),
    CF_ACCOUNT_ID: fc.constantFrom('', '0123456789abcdef'),
    LLM_FALLBACK_PROVIDER: fc.constantFrom('', 'openai'),
    LLM_FALLBACK_MODEL: fc.constantFrom('', 'gpt-4o-mini'),
    LLM_FALLBACK_API_KEY: fc.constantFrom('', KEY),
  });
  await fc.assert(fc.asyncProperty(shapes, async (env) => {
    const { dot, answers } = await look(env);
    return answers ? dot !== 'dot bad' : dot === 'dot bad';
  }), { numRuns: 24 });
});

test('the sidebar reads the fact and does not rebuild it', async () => {
  const src = await readFile(join(ROOT, 'packages/server/ui/console/shell/readouts.js'), 'utf8');
  const block = src.slice(src.indexOf("if (screen === 'provider')"), src.indexOf("if (screen === 'security')"));
  assert.ok(block.includes('answers_possible'), 'the provider dot must read the server\'s own answer, not the pieces of the form');
});

test('the model chip is red exactly when the sidebar dot is', async () => {
  for (const [name, env] of ENVS) {
    const { dot, chip } = await look(env);
    assert.equal(chip === 'down', dot === 'dot bad', `${name}: the model chip is ${JSON.stringify(chip)} and the sidebar dot ${JSON.stringify(dot)}`);
  }
});
