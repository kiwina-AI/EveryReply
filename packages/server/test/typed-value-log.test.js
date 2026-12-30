// A value a caller typed is written to the log only through the one credential
// filter: a key pasted into the sign-in form or the first-administrator form is
// replaced in the log line, and no route writes a caller's own text unfiltered.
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
import { mintSetupToken } from '../../../packages/server/src/auth/setup-token.js';
import * as auth from '../../../packages/server/src/routes/auth.js';
import * as setup from '../../../packages/server/src/routes/setup.js';
import * as keys from '../../../packages/server/src/routes/keys.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** A key of the bakery's provider account, pasted where an address belongs. */
const KEY = ['sk', 'ant', 'api03', 'ZmFrZS1iYWtl' + 'cnkta2V5LTAwMTEyMjMz'].join('-');
const HYPHENATED = 'secret-bakery-oven-door-key-001122334455';
const PW = 'Correct-Horse-9';

/** The installation, with every log line kept. */
async function installation(o = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'er-logline-'));
  const lines = [];
  const stream = new Writable({ write(chunk, _e, cb) { lines.push(String(chunk)); cb(); } });
  const ctx = await createContext({ NODE_TEST_CONTEXT: '1', PORT: '0', JSON_STORE_PATH: join(dir, 'store.json') },
    { logger: { level: 'info' }, stderr: () => {} });
  const app = await buildApp(ctx, { routeModules: [{ name: '0', mod: auth }, { name: '1', mod: setup }, ...(o.withKeys ? [{ name: '2', mod: keys }] : [])], logger: { level: 'info', stream } });
  /** The first administrator, signed in; returns the session cookie. */
  const firstAdministrator = async () => {
    const token = await mintSetupToken(ctx.store, ctx.config.SETUP_TOKEN_TTL_MS, Date.now());
    const r = await app.inject({ method: 'POST', url: '/api/setup', payload: { token, email: 'owner@bakery.example', password: PW } });
    const set = [].concat(r.headers['set-cookie'] ?? []);
    if (r.statusCode !== 200 || set.length === 0) throw new Error(`the first administrator is signed in (${r.statusCode})`);
    return set.map((c) => String(c).split(';')[0]).join('; ');
  };
  return { app, ctx, lines, firstAdministrator, log: () => lines.join('\n'),
    close: async () => { await app.close(); await ctx.store.close(); await rm(dir, { recursive: true, force: true }); } };
}

test('a key pasted into the sign-in form is not in the log line', async () => {
  const i = await installation();
  try {
    await i.app.inject({ method: 'POST', url: '/api/login', payload: { email: KEY, password: PW } });
    assert.ok(i.log().includes('sign-in failed'), 'a refused sign-in is written to the log');
    assert.ok(!i.log().includes(KEY), `the key is in the log line: ${i.log().slice(0, 300)}`);
  } finally { await i.close(); }
});

test('a key pasted into the first-administrator form is not in the log line', async () => {
  const i = await installation();
  try {
    const token = await mintSetupToken(i.ctx.store, i.ctx.config.SETUP_TOKEN_TTL_MS, Date.now());
    const r = await i.app.inject({ method: 'POST', url: '/api/setup', payload: { token, email: `${KEY}@bakery.example`, password: PW } });
    assert.equal(r.statusCode, 200, `the first administrator is created (${r.statusCode} ${r.payload.slice(0, 120)})`);
    assert.ok(i.log().includes('administrator created'), 'the first administrator is written to the log');
    assert.ok(!i.log().includes(KEY), `the key is in the log line: ${i.log().slice(0, 300)}`);
  } finally { await i.close(); }
});

test('whatever credential shape is typed where an address belongs, the log line holds none of it', async () => {
  const i = await installation();
  try {
    await fc.assert(fc.asyncProperty(fc.constantFrom(KEY, HYPHENATED, 'er_abc123_ZmFrZWJha2VyeWtleQ', 'gh' + 'p_' + 'ZmFrZWJha2Vy' + 'eWtleTAwMTEyMg'), async (credential) => {
      i.lines.length = 0;
      await i.app.inject({ method: 'POST', url: '/api/login', payload: { email: credential, password: PW } });
      assert.ok(!i.log().includes(credential), `${credential} is in the log line`);
    }), { numRuns: 12 });
  } finally { await i.close(); }
});

test('an ordinary address is still in the log line, and the sign-in still refuses it', async () => {
  const i = await installation();
  try {
    const r = await i.app.inject({ method: 'POST', url: '/api/login', payload: { email: 'baker@bakery.example', password: PW } });
    assert.equal(r.statusCode, 401, 'a sign-in with an unknown address is refused');
    assert.ok(i.log().includes('baker@bakery.example'), 'an ordinary address is kept in the log line');
  } finally { await i.close(); }
});

test("a key pasted into an API key's name is not in the log line", async () => {
  const i = await installation({ withKeys: true });
  try {
    const cookie = await i.firstAdministrator();
    const r = await i.app.inject({ method: 'POST', url: '/api/keys', headers: { cookie }, payload: { name: KEY, scope: 'read' } });
    assert.equal(r.statusCode, 200, `an API key is created (${r.statusCode})`);
    assert.ok(i.log().includes('api key created'), 'a new API key is written to the log');
    assert.ok(!i.log().includes(KEY), `the key is in the log line: ${i.log().slice(-300)}`);
  } finally { await i.close(); }
});

test('a key pasted into the address of a revoke is not in the log line', async () => {
  const i = await installation({ withKeys: true });
  try {
    const cookie = await i.firstAdministrator();
    i.lines.length = 0;
    await i.app.inject({ method: 'DELETE', url: `/api/keys/${KEY}`, headers: { cookie } });
    assert.ok(!i.log().includes(KEY), `the key is in the log line: ${i.log().slice(-300)}`);
  } finally { await i.close(); }
});

test("no route writes a caller's own text to the log without the one filter", async () => {
  const bad = [];
  const dir = join(ROOT, 'packages/server/src/routes');
  for (const name of await readdir(dir)) {
    if (!name.endsWith('.js')) continue;
    const text = await readFile(join(dir, name), 'utf8');
    const path = relative(ROOT, join(dir, name)).split('\\').join('/');
    // One handler at a time: a name means what it was given in the handler that writes it.
    for (const handler of text.split(/handler:\s*async/).slice(1)) {
      // Text the caller typed: taken from the request and read as a string, not parsed into a number or a choice.
      const typed = [...handler.matchAll(/\bconst (\w+) = (?:str\(|cutText\(|String\()?[^;\n]*req\.(?:body|query|params)\b[^;\n]*;/g)]
        // A value parsed into a number, or chosen between fixed words, is not the caller's own text.
        .filter((m) => !/\b(?:Number|parseInt|parseFloat|parseMinutes|Boolean)\(/.test(m[0]) && !/\?\s*'[^']*'\s*:\s*'/.test(m[0]))
        .map((m) => m[1]);
      if (typed.length === 0) continue;
      for (const [, fields] of handler.matchAll(/req\.log\.\w+\(\{([^}]*)\}/g)) {
        // Each field of the log line, as the value it is given, or as the bare name it shares.
        for (const part of fields.split(',')) {
          const at = part.indexOf(':');
          const value = (at === -1 ? part : part.slice(at + 1)).trim();
          if (!typed.includes(value)) continue;
          bad.push(`${path}: ${value} reaches the log line unfiltered`);
        }
      }
    }
  }
  assert.deepEqual([...new Set(bad)], [], "a route writes a caller's own text to the log without the one credential filter");
});
