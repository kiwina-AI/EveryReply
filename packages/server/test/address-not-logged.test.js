// Every part of a request the server writes to the log passes through the one
// credential filter: a key typed into the address, into the query string or into
// a field of the body is replaced, while a site's row id stays readable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { createContext } from '../../../packages/server/src/server.js';
import { buildApp } from '../../../packages/server/src/http/app.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** A key of the bakery's provider account, typed where an address belongs. */
const KEY = ['sk', 'ant', 'api03', 'ZmFrZS1iYWtl' + 'cnkta2V5LTAwMTEyMjMz'].join('-');
const HYPHENATED = 'secret-bakery-oven-door-key-001122334455';
const SITE_ID = '3f2a9c1e-1111-4000-8000-0000000000ba';

/** An installation whose every log line is kept. */
async function installation() {
  const dir = await mkdtemp(join(tmpdir(), 'er-addr-'));
  const lines = [];
  const stream = new Writable({ write(chunk, _e, cb) { lines.push(String(chunk)); cb(); } });
  const ctx = await createContext({ NODE_TEST_CONTEXT: '1', PORT: '0', JSON_STORE_PATH: join(dir, 'store.json') }, { stderr: () => {} });
  const app = await buildApp(ctx, { routeModules: [], logger: { level: 'info', stream } });
  return { app, ctx, lines, log: () => lines.join('\n'),
    close: async () => { await app.close(); await ctx.store.close(); await rm(dir, { recursive: true, force: true }); } };
}

test('a credential typed into the address is not in the log line of the request', async () => {
  const i = await installation();
  try {
    await i.app.inject({ method: 'GET', url: `/api/tenants/${KEY}/settings` });
    assert.ok(i.log().length > 0, 'a request is written to the log');
    assert.ok(!i.log().includes(KEY), `the key is in the log line: ${i.log().slice(0, 400)}`);
  } finally { await i.close(); }
});

test("a site's row id in the address stays readable in the log line", async () => {
  const i = await installation();
  try {
    await i.app.inject({ method: 'GET', url: `/api/tenants/${SITE_ID}/settings` });
    assert.ok(i.log().includes(SITE_ID), `a row id stays readable: ${i.log().slice(0, 400)}`);
    assert.ok(i.log().includes('/api/tenants/'), 'the address of the request is written to the log');
  } finally { await i.close(); }
});

test('a credential in the query string is not in the log line', async () => {
  const i = await installation();
  try {
    await i.app.inject({ method: 'GET', url: `/api/overview?token=${KEY}` });
    assert.ok(!i.log().includes(KEY), `the key is in the log line: ${i.log().slice(0, 400)}`);
  } finally { await i.close(); }
});

test('whatever credential shape is typed into the address, the log line holds none of it', async () => {
  const i = await installation();
  try {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom(KEY, HYPHENATED, 'er_abc123_ZmFrZWJha2VyeWtleQ', 'gh' + 'p_' + 'ZmFrZWJha2Vy' + 'eWtleTAwMTEyMg', 'xox' + 'b-ZmFrZWJha2VyeQ-001122'),
      fc.constantFrom('/api/tenants/%s/settings', '/api/keys/%s', '/api/limits/%s', '/%s'),
      async (credential, shape) => {
        i.lines.length = 0;
        await i.app.inject({ method: 'GET', url: shape.replace('%s', encodeURIComponent(credential)) });
        assert.ok(!i.log().includes(credential), `${credential} is in the log line of ${shape}`);
      },
    ), { numRuns: 20 });
  } finally { await i.close(); }
});

test('every part of a request the server logs is passed through the one filter', async () => {
  const app = await readFile(join(ROOT, 'packages/server/src/http/app.js'), 'utf8');
  const line = app.split('\n').find((l) => /req\.log\.\w+\(\{[^}]*path:/.test(l));
  assert.ok(line, 'the server writes no request line to the log');
  assert.match(line, /path:\s*redactPath\(/, 'the address of a request reaches the log without the one filter');
  assert.match(line, /query:\s*redactQuery\(/, 'the query string of a request reaches the log without the one filter');
  const scrub = await readFile(join(ROOT, 'packages/server/src/http/log-scrub.js'), 'utf8');
  for (const field of ['name', 'email', 'key', 'prefix', 'message']) {
    assert.ok(new RegExp(`'${field}'`).test(scrub), `the logger does not filter the ${field} field`);
  }
});

test("no route writes a caller's own text to the log without the one filter", async () => {
  const bad = [];
  const dir = join(ROOT, 'packages/server/src/routes');
  const FILTERED = ['name', 'email', 'key', 'prefix', 'message', 'err', 'error', 'cause'];
  for (const file of await readdir(dir)) {
    if (!file.endsWith('.js')) continue;
    const text = await readFile(join(dir, file), 'utf8');
    const path = relative(ROOT, join(dir, file)).split('\\').join('/');
    for (const handler of text.split(/handler:\s*async/).slice(1)) {
      const typed = [...handler.matchAll(/\bconst (\w+) = (?:str\(|cutText\(|String\()?[^;\n]*req\.(?:body|query|params)\b[^;\n]*;/g)]
        .filter((m) => !/\b(?:Number|parseInt|parseFloat|parseMinutes|Boolean)\(/.test(m[0]) && !/\?\s*'[^']*'\s*:\s*'/.test(m[0]))
        .map((m) => m[1]);
      if (typed.length === 0) continue;
      for (const [, fields] of handler.matchAll(/req\.log\.\w+\(\{([^}]*)\}/g)) {
        for (const part of fields.split(',')) {
          const at = part.indexOf(':');
          const key = (at === -1 ? part : part.slice(0, at)).trim();
          const value = (at === -1 ? part : part.slice(at + 1)).trim();
          if (!typed.includes(value)) continue;
          // The logger filters the fields it knows by name; any other name must be filtered here.
          if (FILTERED.includes(key) || /withoutKeys\(|redactedCut\(/.test(value)) continue;
          bad.push(`${path}: ${value} reaches the log line as ${key}, which the logger does not filter`);
        }
      }
    }
  }
  assert.deepEqual([...new Set(bad)], [], "a route writes a caller's own text to the log under a field the logger does not filter");
});
