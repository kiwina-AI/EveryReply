// Every request a provider receives is well-formed JSON text: a lone surrogate in a page, a
// title or a question (text cut inside a character) never reaches a provider, which
// refuses such a body as invalid JSON and leaves the visitor with no answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { ADAPTERS } from '../src/llm-providers.js';
import { stubFetch, reply } from './llm-fakes.js';

const LONE = /\\u[dD][89abAB][0-9a-fA-F]{2}(?!\\u[dD][c-fC-F][0-9a-fA-F]{2})|(?<!\\u[dD][89abAB][0-9a-fA-F]{2})\\u[dD][c-fC-F][0-9a-fA-F]{2}/;
const unit = fc.oneof(
  fc.integer({ min: 0xd800, max: 0xdfff }).map((n) => String.fromCharCode(n)),
  fc.integer({ min: 0x20, max: 0xffff }).map((n) => String.fromCharCode(n)),
);
const text = fc.array(unit, { maxLength: 40 }).map((a) => a.join(''));
const target = (provider) => ({ provider, model: 'm-1', key: 'k', baseUrl: 'https://llm.example.com/v1', account: 'acct', role: 'primary' });
const replies = {
  anthropic: { content: [{ type: 'text', text: '{}' }], stop_reason: 'end_turn' },
  openai: { output_text: '{}', status: 'completed' },
  compat: { choices: [{ message: { content: '{}' }, finish_reason: 'stop' }] },
  cloudflare: { result: { response: '{}' }, success: true },
};

for (const [name, call] of Object.entries(ADAPTERS)) {
  test(`${name}: the body sent is well-formed whatever the system and user text hold`, async () => {
    await fc.assert(fc.asyncProperty(text, text, async (system, user) => {
      const raw = [];
      const f = stubFetch((url, init) => { raw.push(init.body); return reply(200, replies[name]); });
      try { await call(f, target(name), { system, user }, AbortSignal.timeout(5000)); } catch { /* the reply shape is not under test */ }
      assert.ok(raw.length > 0);
      for (const body of raw) {
        assert.equal(LONE.test(body), false, body);
        assert.equal(JSON.stringify(JSON.parse(body)), JSON.stringify(JSON.parse(body)).toWellFormed());
      }
    }), { numRuns: 150 });
  });
}
