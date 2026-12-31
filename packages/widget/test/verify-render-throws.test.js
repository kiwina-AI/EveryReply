// A challenge whose render throws leaves no timer behind: the challenge's timer
// ends with it on every path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVerifier, CHALLENGE_MS } from '../src/browser/verify.js';

test('a Turnstile render that throws at once leaves no challenge timer running', async () => {
  // Only the challenge's own timer counts: the failure report's request timer
  // ends whenever that request does, which no test can schedule.
  const pending = new Map();
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout, realFetch = globalThis.fetch;
  globalThis.setTimeout = (fn, ms, ...a) => { const h = realSet(() => { pending.delete(h); fn(...a); }, ms); pending.set(h, ms); return h; };
  globalThis.clearTimeout = (h) => { pending.delete(h); realClear(h); };
  globalThis.fetch = async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  const node = () => ({ setAttribute() {}, style: { setProperty() {} }, remove() {} });
  const doc = /** @type {any} */ ({
    defaultView: { turnstile: { render() { throw new Error('bad-sitekey'); }, remove() {} } },
    createElement: node, body: { appendChild() {} }, head: { appendChild() {} },
  });
  try {
    const v = createVerifier({ sitekey: 'k', passUrl: 'https://er.example/api/pass', doc });
    assert.equal(await v.start(), '');
    const left = [...pending].filter(([, ms]) => ms === CHALLENGE_MS);
    for (const [h] of pending) realClear(h);
    assert.equal(left.length, 0, `${left.length} timer(s) left running after the render threw`);
  } finally {
    globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; globalThis.fetch = realFetch;
  }
});
