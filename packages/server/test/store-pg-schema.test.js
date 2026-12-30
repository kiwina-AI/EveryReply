// The Postgres start-up migration against a real database: a fresh database,
// an earliest-version database upgraded in place, the once-only menu backfill,
// the current-schema restriction and the password address.
import { ensurePgcrypto } from './helpers/pg-extension.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { PgStore, pgPoolConfig } from '../src/store/pg-store.js';
import { openStore } from '../src/store/index.js';
import { readConfig } from '../../core/src/config.js';

const URL_ = process.env.TEST_DATABASE_URL;
const SKIP = URL_ ? false : 'TEST_DATABASE_URL is not set: the Postgres migration was not run';
const admin = URL_ ? new pg.Pool({ connectionString: URL_, max: 2 }) : null;
const schemas = [];
const roles = [];
after(async () => {
  if (!admin) return;
  for (const s of schemas) await admin.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
  for (const r of roles) await admin.query(`DROP ROLE IF EXISTS ${r}`);
  await admin.end();
});

async function schema() {
  const name = `m_${randomBytes(6).toString('hex')}`;
  await ensurePgcrypto(admin);
  await admin.query(`CREATE SCHEMA ${name}`);
  schemas.push(name);
  return name;
}

const poolFor = (s) => ({ connectionString: URL_, options: `-c search_path=${s}`, max: 3 });

async function shape(s) {
  const cols = await admin.query(
    `SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = $1 ORDER BY table_name, column_name`, [s]);
  const idx = await admin.query(`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 ORDER BY indexname`, [s]);
  return { cols: cols.rows, idx: idx.rows.map((r) => ({ ...r, indexdef: r.indexdef.replaceAll(`${s}.`, '') })) };
}

const LEGACY = `
  CREATE TABLE tenants (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, site_url text NOT NULL,
    site_index jsonb NOT NULL DEFAULT '[]'::jsonb, indexed_at timestamptz NOT NULL DEFAULT now(),
    retention_days integer DEFAULT 30, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE overrides (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, question text NOT NULL, answer text NOT NULL,
    url text, origin text NOT NULL DEFAULT 'manual', created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE conversations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, channel text NOT NULL DEFAULT 'widget',
    question text NOT NULL, answer text NOT NULL, sources jsonb NOT NULL DEFAULT '[]'::jsonb,
    trace jsonb NOT NULL DEFAULT '{}'::jsonb, override_hit boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE server_settings (name text PRIMARY KEY, value text NOT NULL);
  CREATE TABLE try_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT now(),
    kind text NOT NULL, tenant_id uuid, host text, question text, answer text, code text);`;

test('an empty database is given the whole schema by the server, and a second start changes nothing', { skip: SKIP }, async () => {
  const s = await schema();
  const store = new PgStore({ pool: poolFor(s) });
  await store.init();
  const first = await shape(s);
  const tables = [...new Set(first.cols.map((c) => c.table_name))].sort();
  assert.deepEqual(tables, ['admin_users', 'api_keys', 'blocked_domains', 'conversations', 'documents', 'overrides',
    'server_secrets', 'server_settings', 'spend_quotas', 'spend_usage', 'tenants', 'try_log']);
  for (const i of ['overrides_tenant_idx', 'documents_tenant_idx', 'conversations_tenant_idx', 'conversations_session_idx',
    'admin_users_sso_idx', 'try_log_created']) assert.ok(first.idx.some((x) => x.indexname === i), i);
  await store.init();
  assert.deepEqual(await shape(s), first);
  await store.close();
});

test('an earliest-version database opens in place: values kept, shape identical to a fresh one, menu filled once', { skip: SKIP }, async () => {
  const fresh = await schema();
  const f = new PgStore({ pool: poolFor(fresh) });
  await f.init();
  await f.close();

  const decoy = await schema();
  await admin.query(`CREATE TABLE ${decoy}.overrides (id uuid, in_menu boolean)`);
  const s = await schema();
  const c = await admin.connect();
  try {
    await c.query(`SET search_path = ${s}`);
    await c.query(LEGACY);
    const t = (await c.query(`INSERT INTO tenants (name, site_url) VALUES ('Shop', 'https://shop.example.com/') RETURNING id`)).rows[0].id;
    for (let i = 0; i < 6; i++) {
      await c.query(`INSERT INTO overrides (tenant_id, question, answer, created_at) VALUES ($1, $2, 'A', $3)`,
        [t, `Q${i}`, new Date(Date.UTC(2026, 0, 1, 0, 0, 10 - i))]);
    }
    await c.query(`INSERT INTO server_settings VALUES ('turnstile_enabled', 'true')`);
    await c.query(`INSERT INTO try_log (kind, host) VALUES ('build', 'example.com')`);
  } finally { c.release(); }

  const store = new PgStore({ pool: poolFor(s), menuSize: 4 });
  await store.init();
  const [site] = await store.listTenants();
  assert.deepEqual([site.name, site.enabled, site.retention_days, site.greeting], ['Shop', true, 30, '']);
  const menu = (await store.listOverrides(site.id)).filter((o) => o.in_menu).map((o) => o.question).sort();
  assert.deepEqual(menu, ['Q2', 'Q3', 'Q4', 'Q5'], 'the first four by creation time, not the decoy schema\'s column');
  assert.equal((await store.getSettings()).turnstile_enabled, 'true');
  assert.equal((await store.listTryLog(0))[0].host, 'example.com');
  const ids = Object.fromEntries((await store.listOverrides(site.id)).map((o) => [o.question, o.id]));
  await store.setOverrideMenu(site.id, ids.Q5, false);
  await store.setOverrideMenu(site.id, ids.Q0, true);
  await store.close();

  const again = new PgStore({ pool: poolFor(s), menuSize: 4 });
  await again.init();
  const after2 = (await again.listOverrides(site.id)).filter((o) => o.in_menu).map((o) => o.question).sort();
  assert.deepEqual(after2, ['Q0', 'Q2', 'Q3', 'Q4'], 'a later start keeps the owner\'s menu');
  await again.close();
  assert.deepEqual(await shape(s), await shape(fresh));
});

test('two servers starting together on an empty database both open it', { skip: SKIP }, async () => {
  const s = await schema();
  const a = new PgStore({ pool: poolFor(s) });
  const b = new PgStore({ pool: poolFor(s) });
  await Promise.all([a.init(), b.init()]);
  assert.equal((await a.createTenant({ name: 'x', site_url: 'https://shop.example.com/' })).ok, true);
  assert.equal((await b.createTenant({ name: 'y', site_url: 'https://shop.example.com/' })).ok, false);
  await Promise.all([a.close(), b.close()]);
});

test('a password with address characters, given as PGPASSWORD, never changes the address', { skip: SKIP }, async () => {
  const role = `r_${randomBytes(5).toString('hex')}`;
  const password = 'p@ss:w/rd#%41?&=x';
  // The role may not create the extension; another file's schema may have held it and been dropped since.
  await ensurePgcrypto(admin);
  await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password.replaceAll("'", "''")}'`);
  roles.push(role);
  const s = await schema();
  await admin.query(`GRANT ALL ON SCHEMA ${s} TO ${role}`);
  const u = new URL(URL_);
  u.username = role;
  u.password = '';
  const { config } = readConfig({ DATABASE_URL: u.href, PGPASSWORD: password, JSON_STORE_PATH: '/nonexistent/x.json' });
  const store = /** @type {any} */ (await openStore({ ...config, DATABASE_URL: `${u.href}?options=-c%20search_path%3D${s}` }));
  assert.equal(store.kind, 'postgres');
  assert.equal((await store.createTenant({ name: 'x', site_url: 'https://shop.example.com/' })).ok, true);
  await store.close();
  assert.equal(pgPoolConfig('postgres://u:given@db.example.com/x', 'other').connectionString, 'postgres://u:given@db.example.com/x');
});
