// A value from a request that is kept or sent on is cut with cutText, never inside a character:
// a lone surrogate stored in one store and replaced in the other, or sent to a provider, is gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { cleanToken } from '../src/services/turnstile-state.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

test('a token cut to its bound is never cut inside a character', () => {
  const unit = fc.oneof(fc.constant('\u{1F600}'), fc.constant('a'));
  fc.assert(fc.property(fc.array(unit, { minLength: 2040, maxLength: 2100 }), (parts) => {
    assert.equal(lone.test(cleanToken(parts.join(''))), false);
  }), { numRuns: 50 });
});

test('no value read from a request body is cut with slice', () => {
  const bad = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.name.endsWith('.js')) continue;
      readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
        if (/\b(?:b|f|body|v)\.(?:\w+\.)*slice\(0, ?[A-Za-z_0-9]+\)/.test(line) && !/v\.slice\(0, hash\)/.test(line)) bad.push(`${relative(SRC, p)}:${i + 1}`);
        if (/\bv\.slice\(0, ?\d+\)/.test(line)) bad.push(`${relative(SRC, p)}:${i + 1}`);
      });
    }
  };
  walk(SRC);
  assert.deepEqual(bad, []);
});
