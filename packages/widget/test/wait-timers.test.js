// A wait bounded by a timer ends with the work it waits for: the timer is
// cancelled as soon as the race is settled, so a visitor asking a hundred
// questions leaves no hundred timers behind in the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** The timers the page still holds, as the runtime counts them. */
const timersHeld = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;

/** A verifier whose credential arrives at once, driven in a page of its own. */
async function verifierWithPass() {
  const { createVerifier } = await import('../../../packages/widget/src/browser/verify.js');
  const turnstile = { render: (_box, h) => { h.callback('token-value'); return 'w1'; }, remove() {} };
  const doc = /** @type {any} */ ({
    defaultView: { turnstile },
    createElement: () => ({ style: { setProperty() {} }, setAttribute() {}, remove() {}, append() {}, appendChild() {} }),
    body: { append() {}, appendChild() {} },
    head: { append() {}, appendChild() {} },
  });
  globalThis.fetch = /** @type {any} */ (async () => new Response(
    JSON.stringify({ pass: 'pass-value', expires_at: Math.floor(Date.now() / 1000) + 600 }), { status: 200, headers: { 'content-type': 'application/json' } }));
  return createVerifier({ sitekey: '1x00000000000000000000AA', passUrl: 'https://er.kiwina.ai/api/tenants/bakery/pass', doc });
}

test('a credential that arrives leaves no timer behind', async () => {
  const verifier = await verifierWithPass();
  const before = timersHeld();
  const pass = await verifier.get(5000);
  assert.equal(pass, 'pass-value', 'the credential arrived');
  assert.equal(timersHeld(), before, `the wait left ${timersHeld() - before} timer or timers behind`);
});

test('a hundred questions leave no hundred timers behind', async () => {
  const verifier = await verifierWithPass();
  const before = timersHeld();
  // Each question waits for a credential of its own: the one held is given up between them.
  for (let i = 0; i < 100; i++) { assert.equal(await verifier.get(5000), 'pass-value'); verifier.discard(); }
  assert.ok(timersHeld() - before <= 1, `a hundred waits left ${timersHeld() - before} timers behind`);
});

test('every wait bounded by a timer cancels that timer', () => {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  for (const pkg of ['widget', 'core', 'server']) {
    try { walk(join(ROOT, 'packages', pkg, 'src')); } catch { /* a package not installed here */ }
  }
  const bad = [];
  for (const m of out) {
    // A promise settled by a timer or by something else clears the timer when the other comes first.
    for (const at of [...m.text.matchAll(/new Promise\(/g)].map((x) => x.index)) {
      let depth = 0, end = at;
      for (let i = at + 'new Promise'.length; i < m.text.length; i++) {
        if (m.text[i] === '(') depth++;
        else if (m.text[i] === ')' && --depth === 0) { end = i; break; }
      }
      const body = m.text.slice(at, end);
      if (/setTimeout\(/.test(body) && /setInterval\(|\.push\(|addEventListener\(/.test(body) && !/clearTimeout\(/.test(body)) {
        bad.push(`${m.path}: ${body.split('\n')[0].trim().slice(0, 90)}`);
      }
    }
    for (const line of m.text.split('\n')) {
      if (!/Promise\.race\(/.test(line) || !/setTimeout\(/.test(line)) continue;
      if (!/clearTimeout\(/.test(line)) bad.push(`${m.path}: ${line.trim().slice(0, 90)}`);
    }
  }
  assert.deepEqual(bad, [], 'a wait bounded by a timer never cancels it');
});
