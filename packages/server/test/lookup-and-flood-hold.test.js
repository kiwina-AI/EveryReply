// A tag named after an object property parses like any unknown tag; a flood of new callers cannot free a held one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { limitNesting } from '../../core/src/html-depth.js';
import { Limiter } from '../src/http/ratelimit.js';

const INHERITED = Object.getOwnPropertyNames(Object.prototype).map((n) => n.toLowerCase());

test('a tag named after an inherited property never changes how the rest of the page is read', () => {
  fc.assert(fc.property(fc.constantFrom(...INHERITED), fc.integer({ min: 1, max: 4 }), (name, depth) => {
    const tail = '<p>' + 'a'.repeat(2000) + '</p>';
    const plain = limitNesting('<div>'.repeat(depth) + '<span>x</span>' + tail);
    const named = limitNesting('<div>'.repeat(depth) + `<${name}>x</${name}>` + tail);
    return named.endsWith(tail.slice(-50)) && plain.endsWith(tail.slice(-50));
  }), { numRuns: 60 });
});

test('a caller over its limit keeps its count while the table floods with new callers', () => {
  let now = 0;
  const l = new Limiter({ windowMs: 60_000, maxKeys: 100, now: () => now });
  for (let i = 0; i < 13; i += 1) l.hit('login\0held', 12);
  assert.ok(l.hit('login\0held', 12) > 0, 'the caller is over its limit');
  for (let i = 0; i < 1000; i += 1) { now += 1; l.hit(`ask\0flood-${i}`, 12); }
  assert.ok(l.table.size <= 100);
  assert.ok(l.hit('login\0held', 12) > 0, 'a flood of new callers set a caller over its limit free');
});

test('a key just counted is never swept, however full the table', () => {
  let now = 0;
  const l = new Limiter({ windowMs: 60_000, maxKeys: 100, now: () => now });
  for (let i = 0; i < 100; i += 1) { for (let j = 0; j < 3; j += 1) l.hit(`k${i}`, 2); }
  now += 1;
  l.hit('newcomer', 2); l.hit('newcomer', 2);
  assert.equal(l.count('newcomer'), 2);
});

test('the e-mail of a failed sign-in and of a new administrator is logged through the credential filter', () => {
  const auth = readFileSync(new URL('../src/routes/auth.js', import.meta.url), 'utf8');
  const setup = readFileSync(new URL('../src/routes/setup.js', import.meta.url), 'utf8');
  assert.match(auth, /email: withoutKeys\(cutText\(email, 254\)\) \}, 'sign-in failed'/);
  assert.match(setup, /email: withoutKeys\(email\) \}, 'administrator created'/);
});
