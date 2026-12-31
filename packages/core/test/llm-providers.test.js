import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTERS, callAnthropic, callOpenAI, callCompat, callCloudflare, keysSuffix, REPLY_CAP } from '../src/llm-providers.js';
import { LlmError } from '../src/llm-error.js';
import { t } from '../src/strings.js';
import { stubFetch, reply } from './llm-fakes.js';
import { timed, meetsBound } from './helpers/timing.js';

const sig = () => AbortSignal.timeout(5000);
const schema = { type: 'object', properties: { found: { type: 'boolean' }, answer: { type: 'string' } } };
const target = (provider, extra = {}) => ({ provider, model: 'm-1', key: 'the-key', baseUrl: 'https://llm.example.com/v1', account: 'acct', role: 'primary', ...extra });

test('every provider has an adapter', () => {
  assert.deepEqual(Object.keys(ADAPTERS).sort(), ['anthropic', 'cloudflare', 'compat', 'deepseek', 'openai']);
});

test('anthropic: Messages API shape, effort and schema in output_config, usage and truncation', async () => {
  const f = stubFetch(() => reply(200, { content: [{ type: 'text', text: '{"found":true}' }], stop_reason: 'max_tokens', usage: { input_tokens: 120, output_tokens: 30 } }));
  const r = await callAnthropic(f, target('anthropic', { baseUrl: 'https://api.anthropic.com' }), { system: 'S', user: 'U', schema, effort: 'low' }, sig());
  const c = f.calls[0];
  assert.equal(c.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(c.init.headers['x-api-key'], 'the-key');
  assert.ok(c.init.headers['anthropic-version']);
  assert.equal(c.body.max_tokens, 8000);
  assert.deepEqual(c.body.messages, [{ role: 'user', content: 'U' }]);
  assert.deepEqual(c.body.output_config, { effort: 'low', format: { type: 'json_schema', schema } });
  assert.deepEqual(r.usage, { input: 120, output: 30 });
  assert.equal(r.truncated, true);
});

test('anthropic: a refusal is an error with code refusal and is not an outage', async () => {
  const f = stubFetch(() => reply(200, { content: [], stop_reason: 'refusal' }));
  await assert.rejects(callAnthropic(f, target('anthropic'), { system: 'S', user: 'U' }, sig()), (e) => e instanceof LlmError && e.code === 'refusal' && e.outage === false && e.message === t('api.error.llm.refusal'));
});

test('openai: Responses API with instructions, JSON suffix and strict schema', async () => {
  const f = stubFetch(() => reply(200, { output_text: '{"a":1}', status: 'completed', usage: { input_tokens: 10, output_tokens: 5 } }));
  const r = await callOpenAI(f, target('openai'), { system: 'S', user: 'U', schema }, sig());
  const b = f.calls[0].body;
  assert.equal(f.calls[0].url, 'https://llm.example.com/v1/responses');
  assert.equal(f.calls[0].init.headers.authorization, 'Bearer the-key');
  assert.match(b.instructions, /^S\n\nReply with JSON only/);
  assert.equal(b.input, 'U');
  assert.deepEqual(b.text.format, { type: 'json_schema', name: 'reply', strict: true, schema });
  assert.deepEqual(r.usage, { input: 10, output: 5 });
});

test('openai: concatenated output content, incomplete marks truncation with its reason', async () => {
  const f = stubFetch(() => reply(200, { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [{ content: [{ text: 'a' }, { text: 'b' }] }] }));
  const r = await callOpenAI(f, target('openai'), { system: 'S', user: 'U' }, sig());
  assert.equal(r.text, 'ab');
  assert.equal(r.truncated, true);
  assert.equal(r.reason, 'max_output_tokens');
  assert.equal(r.usage, null);
});

test('openai: a 400 naming an unsupported parameter is retried once with model and input only', async () => {
  const f = stubFetch((u, i, n) => (n === 1 ? reply(400, { error: { message: 'Unsupported parameter: text.format' } }) : reply(200, { output_text: 'ok' })));
  const r = await callOpenAI(f, target('openai'), { system: 'S', user: 'U', schema }, sig());
  assert.equal(r.text, 'ok');
  assert.equal(f.calls.length, 2);
  assert.deepEqual(Object.keys(f.calls[1].body).sort(), ['input', 'model']);
  assert.match(f.calls[1].body.input, /^S\n\nReply with JSON only.*\n\nU$/s);
});

test('openai: no text is an error naming the reason', async () => {
  const f = stubFetch(() => reply(200, { status: 'incomplete', incomplete_details: { reason: 'content_filter' }, output: [] }));
  await assert.rejects(callOpenAI(f, target('openai'), { system: 'S', user: 'U' }, sig()), (e) => e.message === t('api.error.llm.no-output-reason', { reason: 'content_filter' }) && e.outage);
});

test('compat: chat completions, json_object, key-naming suffix, bearer only with a key', async () => {
  const f = stubFetch(() => reply(200, { choices: [{ message: { content: '{"found":false}' }, finish_reason: 'length' }], usage: { prompt_tokens: 7, completion_tokens: 3 } }));
  const r = await callCompat(f, target('compat', { key: null }), { system: 'S', user: 'U', schema }, sig());
  const b = f.calls[0].body;
  assert.equal(f.calls[0].url, 'https://llm.example.com/v1/chat/completions');
  assert.equal(f.calls[0].init.headers.authorization, undefined);
  assert.equal(b.max_tokens, 4000);
  assert.deepEqual(b.response_format, { type: 'json_object' });
  assert.ok(b.messages[0].content.endsWith(keysSuffix(schema)));
  assert.match(keysSuffix(schema), /Keys: "found" \(boolean\), "answer" \(string\)/);
  assert.deepEqual(r.usage, { input: 7, output: 3 });
  assert.equal(r.truncated, true);
});

test('compat: empty text is an error with no status (an outage)', async () => {
  const f = stubFetch(() => reply(200, { choices: [{ message: { content: '' } }] }));
  await assert.rejects(callCompat(f, target('compat'), { system: 'S', user: 'U' }, sig()), (e) => e.status === null && e.outage);
});

test('cloudflare: run URL, success false is an error, non-string result serialised, usage read', async () => {
  const ok = stubFetch(() => reply(200, { success: true, result: { response: { found: true }, usage: { prompt_tokens: 4, completion_tokens: 2 } } }));
  const r = await callCloudflare(ok, target('cloudflare', { baseUrl: 'https://api.cloudflare.com/client/v4' }), { system: 'S', user: 'U' }, sig());
  assert.equal(ok.calls[0].url, 'https://api.cloudflare.com/client/v4/accounts/acct/ai/run/m-1');
  assert.equal(ok.calls[0].body.max_tokens, 4000);
  assert.equal(r.text, '{"found":true}');
  assert.deepEqual(r.usage, { input: 4, output: 2 });
  const bad = stubFetch(() => reply(200, { success: false, errors: [{ message: 'capacity' }] }));
  await assert.rejects(callCloudflare(bad, target('cloudflare'), { system: 'S', user: 'U' }, sig()), (e) => e.message === t('api.error.llm.workers-ai-declined', { reasons: 'capacity' }));
});

test('a provider status error is "{label} {status}: {body}" with the status kept', async () => {
  const f = stubFetch(() => reply(503, 'upstream overloaded'));
  await assert.rejects(callOpenAI(f, target('openai'), { system: 'S', user: 'U' }, sig()),
    (e) => e.message === 'OpenAI 503: upstream overloaded' && e.status === 503 && e.outage);
});

test('a provider reply is read under the 8 MiB cap', async () => {
  const big = 'x'.repeat(REPLY_CAP + 10);
  const f = stubFetch(() => new Response(big, { status: 200 }));
  await assert.rejects(callCompat(f, target('compat'), { system: 'S', user: 'U' }, sig()), (e) => e instanceof LlmError && e.status === null);
});

test('a 2xx reply that is not JSON has no status and is an outage', async () => {
  const f = stubFetch(() => new Response('<html>gateway</html>', { status: 200 }));
  await assert.rejects(callAnthropic(f, target('anthropic'), { system: 'S', user: 'U' }, sig()), (e) => e.status === null && e.outage === true);
});

test('a Cloudflare model name stays inside the model path: segments encoded, dot segments dropped', async () => {
  const { modelPath } = await import('../src/llm-providers.js');
  assert.equal(modelPath('@cf/meta/llama-3.1-8b-instruct'), '@cf/meta/llama-3.1-8b-instruct');
  assert.equal(modelPath('../../user/tokens'), '//user/tokens');
  assert.equal(modelPath('a?b#c'), 'a%3Fb%23c');
});

test('a Cloudflare account identifier stays one path segment of letters and digits', async () => {
  const { accountSegment } = await import('../src/llm-providers.js');
  assert.equal(accountSegment('0123abcdEF'), '0123abcdEF');
  for (const bad of ['..', '.', 'a/b', 'a?b', '', null, 'x'.repeat(65)]) assert.equal(accountSegment(bad), '', String(bad));
});

test('a reply of many fences is parsed within one budget', async () => {
  const { stripFences } = await import('../src/llm-json.js');
  const reply = ('```' + 'x'.repeat(1_000_000)).repeat(16);
  assert.equal(meetsBound(() => { const ms = timed(() => stripFences(reply)); return ms < 3000 ? '' : `${Math.round(ms)} ms`; }), '');
});
