// An instrument the server is given is the instrument every path uses. The
// clock, the fetch and the exit a caller injects are named by searching
// createContext for the options it reads: an option the search finds and this
// case cannot see from outside fails the first case, and the clock is driven
// through the paths that report a time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';
import { createContext, wireServer } from '../../../packages/server/src/server.js';
import { buildApp } from '../../../packages/server/src/http/app.js';
import { sitesOf } from '../../../packages/server/src/sites/index.js';
import { PROVIDER_ENDPOINTS } from '../../../packages/core/src/provider-endpoints.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SERVER = join(ROOT, 'packages/server/src/server.js');

/**
 * How each injected instrument is seen from outside a booted context: the clock
 * by the value every path reports, the fetch and the exit by being used.
 */
const SEEN = {
  now: async (ctx, used) => ctx.now === used.marker,
  fetchImpl: async (ctx, used) => {
    await ctx.services.turnstileFetch(PROVIDER_ENDPOINTS.turnstile, { method: 'POST' }).catch(() => {});
    return used.calls > 0;
  },
  exit: async (ctx, used) => {
    const raw = { once: (_name, fn) => fn() };
    ctx.services.restart.after({ close: async () => {} }, raw);
    for (let i = 0; i < 20 && used.calls === 0; i++) await new Promise((r) => setTimeout(r, 5));
    return used.calls > 0;
  },
};

/** A marker instrument that records being used. */
function marked(kind) {
  const used = { calls: 0, marker: null };
  used.marker = kind === 'now'
    ? () => { used.calls += 1; return 1_700_000_000_000; }
    : kind === 'fetchImpl'
      ? async () => { used.calls += 1; return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); }
      : () => { used.calls += 1; };
  return used;
}

/** The option names createContext reads, other than the whole-context override. */
function optionNames() {
  const text = readFileSync(SERVER, 'utf8');
  const at = text.indexOf('export async function createContext');
  assert.ok(at > 0, 'createContext is not in the server module');
  const body = text.slice(at, text.indexOf('\nexport async function startServer'));
  const names = new Set([...body.matchAll(/\bo\.([a-z][A-Za-z0-9]*)/g)].map((m) => m[1]));
  names.delete('inject');
  return [...names].sort();
}

async function booted(o) {
  const dir = await mkdtemp(join(tmpdir(), 'er-instruments-'));
  const env = { NODE_TEST_CONTEXT: '1', PORT: '0', JSON_STORE_PATH: join(dir, 's.json'), UPLOAD_DIR: join(dir, 'u'), LOG_LEVEL: 'silent' };
  const ctx = await createContext(env, { stderr: () => {}, ...o });
  return { ctx, dir };
}

test('every instrument createContext accepts is seen on the context it builds', async () => {
  const names = optionNames();
  assert.ok(names.length >= 3, `${names.length} options read by createContext`);
  // Seams that are not instruments of the running server: where its words go,
  // which routes it mounts, and a seed written before the store is read.
  const NOT_AN_INSTRUMENT = ['stderr', 'logStream', 'logger', 'routeModules', 'beforeContext'];
  const unseen = names.filter((n) => !SEEN[n] && !NOT_AN_INSTRUMENT.includes(n));
  assert.deepEqual(unseen, [], 'an instrument createContext reads is neither driven here nor named');
  const used = {};
  const markers = {};
  for (const n of Object.keys(SEEN)) { used[n] = marked(n); markers[n] = used[n].marker; }
  const { ctx, dir } = await booted(markers);
  try {
    const lost = [];
    for (const n of Object.keys(SEEN)) if (!(await SEEN[n](ctx, used[n]))) lost.push(n);
    assert.deepEqual(lost, [], 'an injected instrument does not reach the paths of the server it was given to');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a path that reports a time reports the clock the server was given', async () => {
  const FIXED = 1_700_000_000_000;
  const { ctx, dir } = await booted({ now: () => FIXED });
  try {
    assert.equal(typeof ctx.now, 'function', 'the context carries no clock');
    assert.equal(ctx.now(), FIXED);
    const sites = sitesOf(ctx);
    assert.ok(sites, 'the sites service is not reachable');
    assert.equal(typeof sites.now, 'function', 'the sites service carries no clock');
    assert.equal(sites.now(), FIXED, 'a site path reads a clock of its own');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the preview tickets read the clock the server was given', async () => {
  const FIXED = 1_700_000_000_000;
  const { ctx, dir } = await booted({ now: () => FIXED });
  const app = await buildApp(ctx);
  try {
    await wireServer(ctx, app);
    const t = ctx.previewTickets.mintFrame('site-a', { id: 'u1', epoch: 1 });
    const payload = JSON.parse(Buffer.from(t.split('.')[0], 'base64url').toString('utf8'));
    assert.equal(payload.x, Math.floor(FIXED / 1000) + 120);
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('a server part built from the context never falls back to the wall clock', () => {
  const walk = (d, out = []) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.js')) out.push(p);
    }
    return out;
  };
  const files = walk(join(ROOT, 'packages/server/src'));
  const fromCtx = files.filter((f) => /export function \w+\(ctx\b/.test(readFileSync(f, 'utf8')));
  assert.ok(fromCtx.length >= 5, `${fromCtx.length} parts built from the context`);
  const wall = fromCtx.filter((f) => /\bo\.now \?\? Date\.now\b/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(ROOT.length));
  assert.deepEqual(wall, []);
});
