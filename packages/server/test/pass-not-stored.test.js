// A visitor pass is never cached.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('the pass route marks every answer as not to be stored', () => {
  const text = readFileSync(new URL('../src/routes/pass.js', import.meta.url), 'utf8');
  const handler = text.slice(text.indexOf("url: '/api/tenants/:id/pass'"));
  const first = handler.indexOf("reply.header('Cache-Control', 'no-store')");
  assert.ok(first > 0 && first < handler.indexOf('reply.code('), 'the header is set before the first answer');
});
