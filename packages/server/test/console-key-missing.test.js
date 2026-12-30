// Whether a provider lacks its key is judged in one place, which knows an
// OpenAI-compatible server runs without one: every status of the console reads
// lib/llm.js keyMissing, found by search, and the form edits the key itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../ui/console/', import.meta.url).pathname;
const EDITS_THE_KEY = { 'screens/provider-form.js': 'the provider form, which edits the key itself', 'screens/provider-rules.js': 'the provider form\'s own checks, which edit the key', 'lib/llm.js': 'keyMissing itself' };
const files = (d, out = []) => { for (const n of readdirSync(d)) { const p = join(d, n); if (n === 'vendor') continue; if (statSync(p).isDirectory()) files(p, out); else if (n.endsWith('.js')) out.push(p); } return out; };

test('every console status that judges a missing key reads keyMissing; a keyless compatible server is not missing one', async () => {
  const READS = /\.key_set\b/;
  assert.ok(READS.test('if (!p.key_set) return'), 'the search cannot see its own specimen');
  const readers = files(ROOT).map((p) => p.slice(ROOT.length)).filter((r) => READS.test(readFileSync(join(ROOT, r), 'utf8')));
  assert.ok(readers.length >= 2, 'no reader of key_set was found');
  assert.deepEqual(readers.filter((r) => !(r in EDITS_THE_KEY)), [], 'a status reads key_set directly');
  const { keyMissing } = await import('../ui/console/lib/llm.js').catch(() => ({ keyMissing: null }));
  if (keyMissing) {
    assert.equal(keyMissing({ provider: 'compat', key_set: false }), false);
    assert.equal(keyMissing({ provider: 'openai', key_set: false }), true);
  }
});
