// No log line carries a credential, whatever the address, the Authorization
// header or the cookie of the request holds. The subjects are every route the
// app registers, taken from the app's own printed tree, so a new route is
// covered the moment it is added.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { randomBytes } from 'node:crypto';
import fc from 'fast-check';
import { createContext, wireServer } from '../src/server.js';
import { buildApp } from '../src/http/app.js';
import { redactQuery, redactPath } from '../src/http/log-redact.js';

/** Every [method, path] the app registers, read from its own printed tree. */
function registered(text) {
  const out = [];
  const stack = [];
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue;
    const bare = raw.replace(/[│├└─]/g, ' ');
    const depth = Math.floor((bare.length - bare.trimStart().length) / 4);
    const body = bare.trim();
    const m = /^(.*?)\s*\(([A-Z, ]+)\)\s*$/.exec(body);
    stack.length = depth;
    stack[depth] = m ? m[1] : body;
    if (!m) continue;
    const path = stack.slice(0, depth + 1).join('');
    for (const method of m[2].split(',').map((x) => x.trim())) out.push([method, path]);
  }
  return out;
}

// A restart ends the process this case runs in; nothing else here changes state
// without a credential, and every request below carries none that is valid.
const SKIP = new Set(['POST /api/system/restart']);
const marker = () => 'ERQA' + randomBytes(16).toString('hex');

test('no log line carries a credential from any address, header or cookie, over every route', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'er-logcreds-'));
  const quiet = { warn() {}, info() {}, error() {}, debug() {} };
  const lines = [];
  const stream = new Writable({ write(chunk, _e, cb) { lines.push(String(chunk)); cb(); } });
  const ctx = await createContext({
    NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'info',
    JSON_STORE_PATH: join(dir, 'store.json'), UPLOAD_DIR: join(dir, 'uploads'),
  }, { logger: quiet });
  const app = await buildApp(ctx, { logger: { level: 'info', stream } });
  const wired = await wireServer(ctx, app);
  const inQuery = marker(), inHeader = marker(), inCookie = marker();
  try {
    const routes = registered(app.printRoutes({ commonPrefix: false })).filter(([m, p]) => !SKIP.has(`${m} ${p}`));
    assert.ok(routes.length > 50, `${routes.length} routes found`);
    for (const [method, path] of routes) {
      const url = path.replace(/:[a-zA-Z]+/g, '0b1c0001-0000-4000-8000-000000000001')
        + `?token=${inQuery}&key=${inQuery}&sig=${inQuery}&t=${inQuery}&pa=${inQuery}`;
      await app.inject({ method, url, headers: { authorization: `Bearer ${inHeader}`, cookie: `er_session=${inCookie}` } });
    }
    const log = lines.join('\n');
    assert.ok(lines.length > 0, 'the log captured nothing');
    for (const [what, value] of [['an address', inQuery], ['the Authorization header', inHeader], ['a cookie', inCookie]]) {
      const held = log.split('\n').filter((l) => l.includes(value)).slice(0, 3);
      assert.deepEqual(held, [], `a credential from ${what} reached the log`);
    }
  } finally {
    await wired.close(); await ctx.store.close(); await rm(dir, { recursive: true, force: true });
  }
});

test('a query value is logged only under a name that cannot carry a credential', () => {
  // A name that is a credential itself, or whose name says it carries one.
  const credentialish = (n) => /^(t|pa|sig|code|state|nonce|key|token|secret|password|authorization)$/i.test(n)
    || /key|token|secret|password|signature/i.test(n);
  fc.assert(fc.property(
    fc.array(fc.tuple(fc.constantFrom('tenant', 'error', 'download', 'token', 'key', 'sig', 'pa', 't', 'code', 'state',
      'nonce', 'password', 'authorization', 'q', 'page'), fc.hexaString({ minLength: 4, maxLength: 24 })), { minLength: 1, maxLength: 6 }),
    (pairs) => {
      const query = pairs.map(([n, v]) => `${n}=${v}`).join('&');
      const out = redactQuery('/api/x?' + query);
      for (const [name, value] of pairs) {
        if (!credentialish(name)) continue;
        assert.equal(out.includes(value), false, `${name}=${value} survives in ${out}`);
      }
    }), { numRuns: 300 });
});

test('a logged parameter keeps its value only in the shape the parameter takes, and a key typed into it never reaches the log', () => {
  const key = fc.constantFrom('sk-', 'sk-ant-', 'ghp_', 'xoxb-').chain((p) => fc.stringMatching(/^[A-Za-z0-9]{24,40}$/).map((r) => p + r));
  fc.assert(fc.property(fc.constantFrom('tenant', 'error', 'download'), key, (name, secret) => {
    const out = redactQuery(`/api/x?${name}=${secret}&${secret}=1`);
    assert.equal(out.includes(secret), false, out);
  }), { numRuns: 300 });
  assert.equal(redactQuery('/x?tenant=7d3f0b1c-1111-4222-8333-944455556666&error=access_denied&download=1'), 'tenant=7d3f0b1c-1111-4222-8333-944455556666&error=access_denied&download=1');
});

test('a key percent-encoded once or twice into a path segment or a parameter name never reaches the log', () => {
  const key = fc.constantFrom('sk-', 'sk-ant-', 'ghp_', 'xoxb-').chain((p) => fc.stringMatching(/^[A-Za-z0-9]{24,40}$/).map((r) => p + r));
  const every = (t) => [...t].map((c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  const encodings = [(t) => every(t), (t) => every(t).replace(/%/g, '%25'), (t) => encodeURIComponent(t)];
  fc.assert(fc.property(key, fc.constantFrom(...encodings.keys()), (secret, i) => {
    const enc = encodings[i](secret);
    const logged = redactPath(`/api/tenants/${enc}/x`) + ' ' + redactQuery(`/api/x?${enc}=1`);
    for (let d = logged, n = 0; n < 4; n++) {
      assert.equal(d.includes(secret), false, logged);
      try { d = decodeURIComponent(d); } catch { break; }
    }
  }), { numRuns: 300 });
  assert.equal(redactPath('/api/tenants/7d3f0b1c-1111-4222-8333-944455556666/docs'), '/api/tenants/7d3f0b1c-1111-4222-8333-944455556666/docs');
  assert.equal(redactPath('/menu%20card/a%'), '/menu%20card/a%');
});
