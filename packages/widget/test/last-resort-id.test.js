// The last resort of the conversation id is unguessable too: where the browser
// offers no random source at all, the id is still 128 bits wide and carries no
// count of milliseconds. This holds the path the placed guard
// packages/widget/test/minted-identifiers.test.js leaves to a named
// exception.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newSessionId } from '../../../packages/widget/src/browser/settings.js';

/** The id a browser offering this crypto object mints. */
function sessionIdWith(crypto) {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  if (crypto === undefined) delete globalThis.crypto;
  else Object.defineProperty(globalThis, 'crypto', { value: crypto, configurable: true, writable: true });
  try { return newSessionId(); } finally {
    if (had) Object.defineProperty(globalThis, 'crypto', had);
    else delete globalThis.crypto;
  }
}

const bitsOf = (id) => (id.match(/[0-9a-f]/g) ?? []).length * 4;

/** Every browser the widget may run in, by what it offers. */
const BROWSERS = [
  ['no crypto object at all', undefined],
  ['a crypto object with neither randomUUID nor getRandomValues', {}],
  ['a crypto object whose randomUUID and getRandomValues both throw', {
    randomUUID() { throw new Error('a secure context is needed'); },
    getRandomValues() { throw new Error('a secure context is needed'); },
  }],
];

test('every browser mints a conversation id of at least 122 bits', () => {
  for (const [what, crypto] of BROWSERS) {
    const id = sessionIdWith(crypto);
    assert.ok(bitsOf(id) >= 122, `${what}: an id of ${bitsOf(id)} bits`);
  }
});

test('no conversation id carries the time it was made', () => {
  const stamps = [String(Date.now()), String(Date.now()).slice(0, 8), String(Math.floor(Date.now() / 1000))];
  for (const [what, crypto] of BROWSERS) {
    const id = sessionIdWith(crypto);
    for (const stamp of stamps) assert.ok(!id.includes(stamp), `${what}: the id carries the time it was made`);
  }
});

test("two visitors of the bakery in the plainest browser are given different ids", () => {
  const ids = new Set(Array.from({ length: 200 }, () => sessionIdWith(undefined)));
  assert.equal(ids.size, 200, 'two conversations were given the same id');
});
