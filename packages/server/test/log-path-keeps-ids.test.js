// A logged path keeps its row ids readable and loses any credential typed into it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { redactPath } from '../src/http/log-redact.js';
import { LOG_SERIALIZERS } from '../src/http/log-scrub.js';

test('a row id in a path or a typed field is kept, a long run beside it is not', () => {
  fc.assert(fc.property(fc.uuid({ version: 4 }), fc.stringMatching(/^[A-Za-z0-9]{24,40}$/), (id, run) => {
    const out = redactPath(`/api/tenants/${id}/keys/${run}`);
    return out.includes(id) && !out.includes(run) && LOG_SERIALIZERS.key(id) === id && !String(LOG_SERIALIZERS.key(run)).includes(run);
  }), { numRuns: 100 });
});

test('every log line field named path passes through the path filter', () => {
  const run = 'ZmFrZWJha2VyeWtleTAwMTEyMjMzNDQ1';
  assert.ok(!LOG_SERIALIZERS.path(`/api/keys/${run}`).includes(run));
});
