// The console's Test control runs one challenge in the page: every way the
// challenge can end settles it with a body for the server, never an exception.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/browser-modules.js';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CORE = new URL('../../core/', import.meta.url);

/** Loads the module with a page around it whose Turnstile script is `ts`. */
async function load(ts) {
  const table = await readFile(fileURLToPath(new URL('strings.json', CORE)), 'utf8');
  globalThis.fetch = /** @type {any} */ (async () => new Response(table, { status: 200 }));
  globalThis.window = /** @type {any} */ ({ turnstile: ts });
  globalThis.document = /** @type {any} */ ({
    getElementById: () => ({}),
    createElement: () => ({}),
    head: { append: (el) => setTimeout(() => el.onload(), 0) },
  });
  const url = pathToFileURL(fileURLToPath(new URL('../ui/console/screens/security-check.js', import.meta.url))).href;
  return import(`${url}?n=${Math.random()}`);
}

test('a challenge that throws while starting settles as unavailable', async () => {
  const m = await load({ render: () => { throw new Error('third-party words'); }, remove() {} });
  assert.deepEqual(await m.challenge('site-key-example'), { error_code: 'unavailable' });
});

test('a challenge that answers or fails settles with the token or the code', async () => {
  const ok = await load({ render: (_b, o) => { setTimeout(() => o.callback('tok'), 0); return 'w1'; }, remove() {} });
  assert.deepEqual(await ok.challenge('site-key-example'), { token: 'tok' });
  const bad = await load({ render: (_b, o) => { setTimeout(() => o['error-callback'](110100), 0); return 'w2'; }, remove() {} });
  assert.deepEqual(await bad.challenge('site-key-example'), { error_code: '110100' });
});

test('a challenge that answers while it is still being rendered is removed once it has an id', async () => {
  for (const answer of [(o) => o.callback('tok'), (o) => o['error-callback'](110100)]) {
    const removed = [];
    const m = await load({ render: (_b, o) => { answer(o); return 'w3'; }, remove: (id) => removed.push(id) });
    await m.challenge('site-key-example');
    assert.deepEqual(removed, ['w3']);
  }
});
