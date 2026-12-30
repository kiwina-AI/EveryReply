import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { isExcluded, excludedBy, unmatchedRules } from '../src/excludes.js';

const U = 'https://www.example.com';
const seg = fc.constantFrom('admin', 'Shop', 'a%2Fb', 'caf%C3%A9', 'x', 'blog', '..', 'p?q=1');
const path = fc.array(seg, { maxLength: 4 }).map((s) => '/' + s.join('/'));
const rule = fc.oneof(path, path.map((p) => p + '*'), path.map((p) => U + p), fc.constant(' /Admin '), fc.constant(''));

test('the first ignoring rule and the unused rules agree with one rule at a time', () => {
  fc.assert(fc.property(fc.array(path, { maxLength: 12 }), fc.array(rule, { maxLength: 8 }), (paths, rules) => {
    const urls = paths.map((p) => U + p);
    for (const url of urls) assert.equal(excludedBy(url, rules), rules.find((r) => isExcluded(url, [r])) ?? null);
    assert.deepEqual(unmatchedRules(urls.map((url) => ({ url })), rules), rules.filter((r) => !urls.some((url) => isExcluded(url, [r]))));
  }), { numRuns: 400 });
});

test('no route or module asks the ignore rules one rule at a time per page', () => {
  const files = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) { if (!['node_modules', 'test', 'build'].includes(e.name)) walk(p); } else if (p.endsWith('.js')) files.push(p); } };
  walk(new URL('../../', import.meta.url).pathname);
  assert.ok(files.length > 50, 'the source files were not found');
  const offenders = files.filter((f) => /isExcluded\([^)]*,\s*\[/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(offenders, []);
  // Every other module makes the rules ready once with ruleMatcher and asks it per address.
  const perCall = files.filter((f) => !f.endsWith('/core/src/excludes.js') && /\b(isExcluded|excludedBy)\(/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(perCall.map((f) => f.slice(f.indexOf('packages/'))), []);
});
