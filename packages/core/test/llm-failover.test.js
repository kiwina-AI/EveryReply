import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLlm } from '../src/llm.js';
import { planLlm } from '../src/llm-config.js';
import { isOutageStatus } from '../src/llm-error.js';
import { stubFetch, reply, cfg } from './llm-fakes.js';

const withBackup = cfg({ LLM_FALLBACK_PROVIDER: 'compat', LLM_FALLBACK_MODEL: 'local-m', LLM_FALLBACK_BASE_URL: 'https://backup.example.com/v1', LLM_FALLBACK_API_KEY: 'backup-key-value' });
const okCompat = () => reply(200, { choices: [{ message: { content: 'backup answer' } }], usage: { prompt_tokens: 3, completion_tokens: 2 } });
const isPrimary = (u) => u.startsWith('https://api.openai.com');

/** @param {(url:string) => any} primary */
function llmWith(primary, config = withBackup, extra = {}) {
  const f = stubFetch((u) => (isPrimary(u) ? primary(u) : okCompat()));
  return { llm: createLlm({ plan: planLlm(config), fetch: f, ...extra }), f };
}

test('outage statuses are 401, 403, 408, 429, 5xx and none', () => {
  for (const s of [401, 403, 408, 429, 500, 502, 503, null]) assert.equal(isOutageStatus(s), true, String(s));
  for (const s of [400, 404, 409, 422]) assert.equal(isOutageStatus(s), false, String(s));
});

for (const status of [401, 403, 408, 429, 500, 503]) {
  test(`an outage (${status}) fails over to the backup, which answers degraded`, async () => {
    const { llm, f } = llmWith(() => reply(status, 'nope'));
    const r = await llm.complete({ system: 'S', user: 'U' });
    assert.equal(r.text, 'backup answer');
    assert.equal(r.role, 'backup');
    assert.equal(r.provider, 'compat');
    assert.equal(r.degraded, true);
    assert.equal(f.calls.length, 2);
    assert.equal(llm.status.snapshot().failovers, 1);
  });
}

test('a connection failure or hang is an outage and fails over', async () => {
  const { llm } = llmWith(() => { throw new TypeError('fetch failed'); });
  assert.equal((await llm.complete({ system: 'S', user: 'U' })).role, 'backup');
});

test('a malformed reply (200, not JSON) fails over to the backup', async () => {
  const { llm } = llmWith(() => new Response('<html>oops</html>', { status: 200 }));
  const r = await llm.complete({ system: 'S', user: 'U' });
  assert.equal(r.role, 'backup');
});

test('a reply that cannot be read as the requested JSON fails over', async () => {
  const f = stubFetch((u) => (isPrimary(u) ? reply(200, { output_text: '' }) : reply(200, { choices: [{ message: { content: '{"found":true,"answer":"x"}' } }] })));
  const llm = createLlm({ plan: planLlm(withBackup), fetch: f });
  const r = await llm.complete({ system: 'S', user: 'U', kind: 'answer', schema: { type: 'object' } });
  assert.deepEqual(r.value, { found: true, answer: 'x' });
  assert.equal(r.role, 'backup');
});

test('a 400 is our bug and does not fail over', async () => {
  const { llm, f } = llmWith(() => reply(400, 'bad request'));
  await assert.rejects(llm.complete({ system: 'S', user: 'U' }), (e) => e.status === 400 && e.role === 'primary');
  assert.equal(f.calls.length, 1);
  assert.equal(llm.status.snapshot().total_failures, 1);
});

test('when both fail, the backup error carries the primary and each kind is its own', async () => {
  const f = stubFetch((u) => (isPrimary(u) ? reply(429, 'slow down') : reply(401, 'bad key')));
  const llm = createLlm({ plan: planLlm(withBackup), fetch: f });
  await assert.rejects(llm.complete({ system: 'S', user: 'U' }), (e) => e.role === 'backup' && e.status === 401 && e.primary?.status === 429);
  const s = llm.status.snapshot();
  assert.equal(s.last_failure_kind, 'limit');
  assert.equal(s.last_backup_failure_kind, 'key');
});

test('one deadline covers the chain; the backup gets only what is left', async () => {
  let clock = 0;
  const f = stubFetch((u, init) => {
    if (isPrimary(u)) { clock += 89_000; return reply(503, 'busy'); }
    return okCompat();
  });
  const llm = createLlm({ plan: planLlm(withBackup), fetch: f, now: () => clock });
  const r = await llm.complete({ system: 'S', user: 'U' });
  assert.equal(r.role, 'backup');
  clock = 0;
  const f2 = stubFetch((u) => { if (isPrimary(u)) { clock += 95_000; return reply(503, 'busy'); } return okCompat(); });
  const llm2 = createLlm({ plan: planLlm(withBackup), fetch: f2, now: () => clock });
  await assert.rejects(llm2.complete({ system: 'S', user: 'U' }), (e) => e.status === 503 && e.role === 'primary');
  assert.equal(f2.calls.length, 1);
});

test('a hung primary is aborted at the chain deadline and its error is raised', async () => {
  const f = stubFetch((u, init) => (isPrimary(u)
    ? new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason)))
    : okCompat()));
  const llm = createLlm({ plan: planLlm(withBackup), fetch: f, deadlineMs: 50 });
  const keepAlive = setTimeout(() => {}, 5000); // the deadline timer does not hold the event loop
  await assert.rejects(llm.complete({ system: 'S', user: 'U' }), (e) => e.status === null && e.outage && e.role === 'primary');
  clearTimeout(keepAlive);
  assert.equal(f.calls.length, 1);
});

test('the backup request never carries the primary key', async () => {
  const { llm, f } = llmWith(() => reply(500, 'x'));
  await llm.complete({ system: 'S', user: 'U' });
  assert.equal(f.calls[1].init.headers.authorization, 'Bearer backup-key-value');
  assert.ok(!JSON.stringify(f.calls[1]).includes('primary-key-value'));
});

test('per-call fields are fresh on every call', async () => {
  let fail = true;
  const { llm } = llmWith(() => (fail ? reply(500, 'x') : reply(200, { output_text: 'primary answer' })));
  const a = await llm.complete({ system: 'S', user: 'U' });
  fail = false;
  const b = await llm.complete({ system: 'S', user: 'U' });
  assert.equal(a.role, 'backup');
  assert.equal(b.role, 'primary');
  assert.equal(b.degraded, false);
  assert.equal(b.primaryError, null);
  assert.equal(llm.status.snapshot().last_answer_role, 'primary');
});

test('a configuration error is raised without a call and is not counted as a provider failure', async () => {
  const f = stubFetch(() => reply(200, {}));
  const llm = createLlm({ plan: planLlm(cfg({ LLM_MODEL: null })), fetch: f });
  await assert.rejects(llm.complete({ system: 'S', user: 'U' }), (e) => e.code === 'llm_config');
  assert.equal(f.calls.length, 0);
  assert.equal(llm.status.snapshot().total_failures, 0);
  assert.equal(llm.available, false);
});

test('the status names the provider that actually answered', async () => {
  const { llm } = llmWith(() => reply(503, 'x'));
  await llm.complete({ system: 'S', user: 'U' });
  const s = llm.status.snapshot();
  assert.equal(s.last_answer_provider, 'compat');
  assert.equal(s.last_answer_role, 'backup');
  assert.ok(s.last_failover_at);
});

test('a chain with nothing to ask refuses with a provider error, never with nothing', async () => {
  const { LlmError, LLM_CODES } = await import('../src/llm-error.js');
  const f = stubFetch(() => okCompat());
  for (const plan of [{ primary: null, backup: null, error: null }, { ...planLlm(cfg({})), backup: null }]) {
    const meter = { check: async () => ({ mode: 'budget_backup', reason: 'spent' }), charge: async () => ({ cost: 0 }) };
    const llm = createLlm({ plan, fetch: f, meter });
    const err = await llm.complete({ system: 'S', user: 'U' }, { scope: { tenantId: 't' } }).then(() => null, (e) => e);
    assert.ok(err instanceof LlmError, String(err));
    assert.equal(err.code, LLM_CODES.QUOTA);
  }
  const bare = createLlm({ plan: { primary: null, backup: null, error: null }, fetch: f });
  const err = await bare.complete({ system: 'S', user: 'U' }).then(() => null, (e) => e);
  assert.ok(err instanceof LlmError, String(err));
});
