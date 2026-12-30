// A reply the product will not read is let go through the one mechanism, so the
// connection is released instead of being held until the body drains. Every
// place that refuses a reply on its status is found by search.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPrices } from '../../../packages/core/src/prices.js';
import { verifyTurnstile } from '../../../packages/core/src/turnstile-verify.js';
import { readJsonDocument } from '../../../packages/server/src/sso/discovery.js';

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
 * A refusal on a reply's status whose body is read all the same, with the
 * reason it needs no letting go.
 */
const READS_THE_BODY = new Set([
  'packages/core/src/provider-fetch.js',
  'packages/core/src/llm.js',
]);

const REFUSAL = /if\s*\(\s*(?:!\s*res\.ok|res\.status\s*(?:===|>=|>|!==|<)[^)]*)\)\s*(\{[^}]*\}|[^;\n]*;)/g;
// The reply is the caller's to let go unless it was fetched right here.
const FETCHED_HERE = /=\s*await\s+(?:fetch|fetcher|transport|doFetch|request)\s*\(/;
// A body already read needs no letting go.
const BODY_READ = /readJsonCapped\(|readRobotsCapped\(|readCapped\(|res\.(?:text|json|arrayBuffer)\(/;

test('every refusal on a reply\'s status lets the body go', () => {
  const files = sourceFiles();
  assert.ok(files.length > 50, `${files.length} source files`);
  const bad = [];
  let refusals = 0;
  for (const f of files) {
    if (READS_THE_BODY.has(f.path)) continue;
    for (const m of f.text.matchAll(REFUSAL)) {
      // Only a refusal that ends the read here: one that returns or throws.
      if (!/\breturn\b|\bthrow\b/.test(m[1])) continue;
      const before = f.text.slice(Math.max(0, m.index - 900), m.index);
      const at = before.search(FETCHED_HERE);
      if (at < 0) continue; // the reply came from the caller, which lets it go
      if (BODY_READ.test(before.slice(at))) continue; // the body was read before the refusal
      refusals++;
      if (!/discardBody\(/.test(m[1])) bad.push(`${f.path}: ${m[0].replace(/\s+/g, ' ').slice(0, 90)}`);
    }
  }
  assert.ok(refusals >= 4, `${refusals} refusals on a status`);
  assert.deepEqual(bad.sort(), [], 'a refused reply is held open');
});

/** A reply whose body records whether it was let go. */
function reply(status) {
  const state = { released: false };
  const body = { cancel: async () => { state.released = true; }, destroy: () => { state.released = true; } };
  return { state, res: { ok: status >= 200 && status < 300, status, statusText: '', headers: new Map(), body } };
}

test("the rate list of the bakery's installation lets a refused reply go", async () => {
  const r = reply(503);
  const prices = createPrices({ config: {}, store: { settingGet: async () => null }, fetch: async () => r.res });
  await prices.list({ wait: true });
  assert.ok(prices.error, 'the refused rate list was taken as read');
  assert.equal(r.state.released, true, 'the refused rate list was held open');
});

test('the token check lets a refused reply go', async () => {
  const r = reply(503);
  const out = await verifyTurnstile({ fetch: async () => r.res, secret: 's', token: 't' });
  assert.equal(out.outcome, 'unknown');
  assert.equal(r.state.released, true, 'the refused token check was held open');
});

test('the single sign-on document read lets a refused reply go', async () => {
  const r = reply(404);
  await assert.rejects(() => readJsonDocument(async () => r.res, 'https://login.example/.well-known/openid-configuration'));
  assert.equal(r.state.released, true, 'the refused document read was held open');
});
