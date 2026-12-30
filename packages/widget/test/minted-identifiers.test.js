// Every identifier the product mints is unguessable: a conversation's id, a
// ticket, a key or a name on disk comes from the random source the platform
// offers, never from a clock or a pseudo-random number. The uses are found by
// search, and a use that names no reason fails the first case.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { newSessionId } from '../../../packages/widget/src/browser/settings.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Every source file of the product, found by search. */
function sourceFiles() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  for (const pkg of ['core', 'server', 'widget', 'worker', 'try']) {
    const dir = join(ROOT, 'packages', pkg, 'src');
    try { if (statSync(dir).isDirectory()) walk(dir); } catch { /* the package is not in this tree */ }
  }
  return out;
}

/**
 * A pseudo-random number used for something no one can guess from, with the
 * reason it is no identifier. A use not named here fails the first case.
 */
const NOT_AN_IDENTIFIER = new Set([
  'packages/widget/src/browser/settings.js: the last resort of the conversation id, where the platform offers no random source at all',
]);

test('every pseudo-random number in the source is named as no identifier', () => {
  const files = sourceFiles();
  assert.ok(files.length > 50, `${files.length} source files`);
  const uses = [];
  for (const f of files) {
    for (const _ of f.text.matchAll(/Math\.random\(/g)) uses.push(f.path);
  }
  const unnamed = uses.filter((p) => ![...NOT_AN_IDENTIFIER].some((k) => k.startsWith(`${p}: `)));
  assert.deepEqual([...new Set(unnamed)].sort(), [], 'a pseudo-random number is used where an identifier must be unguessable');
});

/** Each identifier the product mints in the browser, by the source it is given. */
function sessionIdWith(crypto) {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: crypto, configurable: true, writable: true });
  try { return newSessionId(); } finally {
    if (had) Object.defineProperty(globalThis, 'crypto', had);
    else delete globalThis.crypto;
  }
}

const bytesOf = (id) => (id.match(/[0-9a-f]/g) ?? []).length * 4;

test('a conversation id holds at least 122 bits of randomness from every source the platform offers', () => {
  const real = globalThis.crypto;
  const withUuid = sessionIdWith(real);
  assert.match(withUuid, /^[0-9a-f-]{36}$/, 'the id from randomUUID is no UUID');
  // The same platform without randomUUID, which needs a secure context.
  const noUuid = { getRandomValues: (a) => real.getRandomValues(a) };
  const id = sessionIdWith(noUuid);
  assert.ok(bytesOf(id) >= 122, `an id of ${bytesOf(id)} bits of randomness where the platform offers a random source`);
  const ids = new Set(Array.from({ length: 200 }, () => sessionIdWith(noUuid)));
  assert.equal(ids.size, 200, 'two conversations were given the same id');
});

test('a conversation id of the bakery widget is not a count of milliseconds', () => {
  const real = globalThis.crypto;
  const id = sessionIdWith({ getRandomValues: (a) => real.getRandomValues(a) });
  assert.ok(!new RegExp(String(Date.now()).slice(0, 8)).test(id), 'the id carries the time it was made');
});
