// A primary AI provider that answered and then failed reads as failing on every surface;
// one that answered after its failure reads as answering.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createProviderStatus } from '../../core/src/llm-status.js';
import { primaryFailing } from '../ui/console/lib/llm-health.js';

test('the primary that answered, then failed, is failing; answering again clears it', () => {
  let at = Date.parse('2026-12-31T10:00:00Z');
  const s = createProviderStatus(() => at);
  s.answered('openai', 'primary');
  assert.equal(primaryFailing(s.snapshot()), null);
  at += 1000;
  const err = Object.assign(new Error('down'), { status: 503 });
  s.failed(err);
  assert.notEqual(primaryFailing(s.snapshot()), null, 'a failure after the last answer is shown');
  at += 1000;
  s.answered('openai', 'primary');
  assert.equal(primaryFailing(s.snapshot()), null);
  at += 1000;
  s.answered('anthropic', 'backup');
  s.failed(Object.assign(new Error('both'), { status: 503, primary: err }));
  assert.notEqual(primaryFailing(s.snapshot()), null);
});

test('no console module judges the primary from the failure kind on its own', () => {
  const root = new URL('../ui/console/', import.meta.url).pathname;
  const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : []; });
  for (const f of walk(root)) {
    if (f.endsWith('llm-health.js')) continue;
    assert.doesNotMatch(readFileSync(f, 'utf8'), /last_answer_role\s*!==\s*'primary'/, f);
  }
});
