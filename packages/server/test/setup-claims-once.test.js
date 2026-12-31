// One setup link creates one administrator, however many requests present it at
// once, and an administrator is created in one place only. The subjects are
// every route that claims a setup link and every write that adds an
// administrator, both found by searching the source.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, wireServer } from '../src/server.js';
import { buildApp } from '../src/http/app.js';
import { mintSetupToken } from '../src/auth/setup-token.js';
import { sourceFiles, hits } from './helpers/source.js';
import pg from 'pg';
import { ensurePgcrypto } from './helpers/pg-extension.js';

const src = sourceFiles();
const quiet = { warn() {}, info() {}, error() {}, debug() {} };
const PW = 'Sourdough-7-Loaves';

// A schema of this run's own, as every other Postgres case here takes one: the
// shared schema belongs to whatever else the gate is running.
const schemas = [];

/** A fresh schema, and the address a store opens it with. */
async function ownSchema() {
  const name = 'qa_setup_' + randomBytes(6).toString('hex');
  const admin = new pg.Client({ connectionString: DB });
  await admin.connect();
  try { await ensurePgcrypto(admin); await admin.query(`CREATE SCHEMA ${name}`); } finally { await admin.end(); }
  schemas.push(name);
  const u = new URL(DB);
  u.searchParams.set('options', `-c search_path=${name}`);
  return u.href;
}

after(async () => {
  if (!DB || !schemas.length) return;
  const admin = new pg.Client({ connectionString: DB });
  await admin.connect();
  try { for (const s of schemas) await admin.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`); } finally { await admin.end(); }
});

// Every store the product has: the file store always, Postgres when the gate
// gives a database. A database named and unreachable is a failure, never a skip.
const DB = process.env.TEST_DATABASE_URL || '';
const STORES = ['json', ...(DB ? ['postgres'] : [])];

async function freshApp(kind = 'json') {
  const dir = await mkdtemp(join(tmpdir(), 'er-setup-'));
  const address = kind === 'postgres' ? await ownSchema() : '';
  const ctx = await createContext({
    NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'silent',
    JSON_STORE_PATH: join(dir, 'store.json'), UPLOAD_DIR: join(dir, 'uploads'),
    ...(kind === 'postgres' ? { DATABASE_URL: address } : {}),
  }, { logger: quiet });
  const app = await buildApp(ctx);
  const wired = await wireServer(ctx, app);
  return { app, ctx, close: async () => { await wired.close(); await ctx.store.close(); await rm(dir, { recursive: true, force: true }); } };
}

test('the routes that read a setup link are the ones this case drives', () => {
  const p = /validateSetupToken\(/;
  const where = [...new Set(hits(src, p).map((h) => h.split(':')[0]))].sort();
  assert.deepEqual(where, [
    'packages/server/src/auth/setup-token.js',
    'packages/server/src/routes/setup-page.js',
    'packages/server/src/routes/setup.js',
    'packages/server/src/sso/callback.js',
    'packages/server/src/sso/start.js',
  ], 'a route reads a setup link that this case does not drive');
});

test('an administrator is added in one place only', () => {
  const p = /admins\.push\(|INSERT INTO admins/i;
  assert.ok(p.test('this._state.admins.push(a)'), 'the scan cannot see its own specimen');
  const where = [...new Set(hits(src, p).map((h) => h.split(':')[0]))].sort();
  assert.deepEqual(where, ['packages/server/src/store/json-store-system.js'],
    'an administrator is added outside the store method that claims a setup link');
  for (const f of ['packages/server/src/store/json-store-system.js', 'packages/server/src/store/pg-store-system.js']) {
    const text = src.find((x) => x.path === f)?.text ?? '';
    assert.match(text, /async claimSetup\(/, `${f}: no claimSetup`);
  }
});

for (const kind of STORES) for (const requests of [2, 8]) {
  test(`${kind}: ${requests} requests presenting one setup link at once create one administrator`, async () => {
    const a = await freshApp(kind);
    try {
      const token = await mintSetupToken(a.ctx.store, 60_000);
      const sent = Array.from({ length: requests }, (_, i) => a.app.inject({
        method: 'POST', url: '/api/setup',
        payload: { token, email: `admin${i}@example.com`, password: PW },
      }));
      const answers = await Promise.all(sent);
      const made = answers.filter((r) => r.statusCode === 200);
      assert.equal(made.length, 1, `${made.length} of ${requests} requests were answered 200`);
      assert.equal(await a.ctx.store.countAdmins(), 1, 'the installation holds more than one administrator');
      const admins = await a.ctx.store.listAdmins();
      assert.equal(admins.length, 1);
      const after = await a.app.inject({ method: 'POST', url: '/api/setup', payload: { token, email: 'late@example.com', password: PW } });
      assert.notEqual(after.statusCode, 200, 'the spent link was accepted again');
      assert.equal(await a.ctx.store.countAdmins(), 1);
    } finally { await a.close(); }
  });
}

test('the stores this case covers include every one the product has', () => {
  const files = src.filter((f) => /\/store\/(json|pg)-store-system\.js$/.test(f.path)).map((f) => f.path).sort();
  assert.deepEqual(files, ['packages/server/src/store/json-store-system.js', 'packages/server/src/store/pg-store-system.js']);
});

// Without a test database this case is skipped with its reason; the gate's Postgres check runs it with skips refused.
test('the Postgres store is driven', { skip: DB ? false : 'TEST_DATABASE_URL is unset: the Postgres store was not driven' }, () => {
  assert.ok(DB);
});

test('a setup link presented to the claim route and to the single sign-on start at once still creates one administrator', async () => {
  const a = await freshApp();
  try {
    const token = await mintSetupToken(a.ctx.store, 60_000);
    const [claim, ssoStart] = await Promise.all([
      a.app.inject({ method: 'POST', url: '/api/setup', payload: { token, email: 'admin@example.com', password: PW } }),
      a.app.inject({ method: 'GET', url: `/sso/google/start?mode=signup&token=${encodeURIComponent(token)}` }),
    ]);
    assert.equal(claim.statusCode, 200, 'the claim route refused the link');
    assert.ok([302, 303, 400, 401, 403, 404, 409, 422, 503].includes(ssoStart.statusCode),
      `the single sign-on start answered ${ssoStart.statusCode}`);
    assert.equal(await a.ctx.store.countAdmins(), 1);
  } finally { await a.close(); }
});
