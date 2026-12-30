// The credential filter spares a model name and nothing else: every
// credential shape the product meets is replaced, however it is written, and a
// provider's model name is still readable in a log line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { withoutKeys } from '../../../packages/core/src/text.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** Model names a provider really answers with: these stay readable. */
const MODEL_NAMES = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'deepseek-chat', 'gpt-4o-mini', 'llama-3.1-70b-instruct'];
/** Credential words a key is built from: a run holding one is a credential, never a model name. */
/** A vendor-shaped key, assembled here and never written whole. */
const vendorShape = ['sk', 'ant', 'api03', 'ZmFrZS1iYWtl' + 'cnkta2V5LTAwMQ'].join('-');
const CREDENTIAL_WORDS = ['sk', 'pk', 'rk', 'ak', 'key', 'keys', 'token', 'secret', 'bearer', 'pass', 'password'];

test("a provider's refusal names its model, and the key beside it is gone", () => {
  const line = `model claude-opus-5-5 refused the question, key ${vendorShape} rejected`;
  const out = withoutKeys(line);
  assert.match(out, /claude-opus-5-5/, 'the model name was taken out of the line');
  assert.ok(!out.includes('ZmFrZS1iYWtlcnkta2V5LTAwMQ'), `the key was left in the line: ${out}`);
});

test('a credential written as lower-case words joined by hyphens is replaced', () => {
  for (const credential of [
    vendorShape,
    'secret-bakery-oven-door-key-001122334455',
    'token-bakery-counter-till-9988776655443322',
    'bakery-api-key-3344556677889900aabbccdd',
    'pass-bakery-cellar-door-556677889900aabb',
  ]) {
    const out = withoutKeys(`the provider answered: ${credential}`);
    assert.ok(!out.includes(credential), `a credential was spared as a model name: ${out}`);
  }
});

test('every model name the product meets is still readable', () => {
  for (const name of MODEL_NAMES) {
    assert.match(withoutKeys(`model ${name} answered`), new RegExp(name.replace(/\./g, '\\.')), `the model name ${name} was replaced`);
  }
});

test('no run of lower-case words built from a credential word is spared, whatever the words', () => {
  fc.assert(fc.property(
    fc.constantFrom(...CREDENTIAL_WORDS),
    fc.array(fc.stringMatching(/^[a-z]{3,10}$/), { minLength: 2, maxLength: 4 }),
    fc.stringMatching(/^[a-z0-9]{10,12}$/),
    fc.nat({ max: 5 }),
    (word, words, tail, at) => {
      const parts = [...words, tail];
      parts.splice(Math.min(at, parts.length), 0, word);
      const run = parts.join('-');
      const out = withoutKeys(`error from the provider: ${run}`);
      assert.ok(!out.includes(run), `a run holding the credential word "${word}" was spared: ${run}`);
    },
  ), { numRuns: 300 });
});

test('a long run of one word is replaced, and a short hyphenated name is left alone', () => {
  const long = 'ZmFrZWJha2VyeWtleTAwMTEyMjMzNDQ1NTY2Nzc4OA';
  assert.ok(!withoutKeys(`answer: ${long}`).includes(long), 'a long run is replaced');
  assert.match(withoutKeys('model gpt-4o-mini answered'), /gpt-4o-mini/, 'a short hyphenated model name is left alone');
});

test('the one filter holds the only exception, and no module writes a second one', () => {
  const text = readFileSync(join(ROOT, 'packages/core/src/text.js'), 'utf8');
  assert.match(text, /MODEL_NAME/, 'the one credential filter has no rule for a model name');
  const bad = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) {
        const path = relative(ROOT, p).split('\\').join('/');
        if (path === 'packages/core/src/text.js') continue;
        const body = readFileSync(p, 'utf8');
        // A second place deciding what looks like a credential is a second answer to the same question.
        if (/\[redacted\]/.test(body) && !/withoutKeys|redactedCut/.test(body)) bad.push(path);
      }
    }
  };
  for (const pkg of ['core', 'server', 'widget', 'worker', 'try']) {
    const dir = join(ROOT, 'packages', pkg, 'src');
    try { if (statSync(dir).isDirectory()) walk(dir); } catch { /* a package without a source folder */ }
  }
  assert.deepEqual(bad, [], 'a module decides for itself what a credential looks like');
});
