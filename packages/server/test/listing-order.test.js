// Every listing a reader sees is ordered by time, and the file store and
// Postgres return the same order. The subjects are every listing method of the
// store interface, taken from the interface itself, so a listing added later
// fails this case until it is covered here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { ensurePgcrypto } from './helpers/pg-extension.js';
import { JsonStore } from '../src/store/json-store.js';
import { PgStore } from '../src/store/pg-store.js';
import { STORE_METHODS } from '../src/store/interface.js';

const DB = process.env.TEST_DATABASE_URL || '';
const dirs = [];
const schemas = [];

// Three times on a Tuesday, a Wednesday and a Thursday: a comparison of the
// printed weekday orders them Thursday, Tuesday, Wednesday, which no comparison
// of the times themselves can give. The fourth time differs in its millisecond
// part only, where a comparison of printed numbers would order 10 before 2.
const TIMES = [
  Date.UTC(2026, 11, 1, 9, 0, 0, 2),
  Date.UTC(2026, 11, 2, 9, 0, 0, 10),
  Date.UTC(2026, 11, 3, 9, 0, 0, 1),
];

/** Listings this case does not drive, each for a stated reason. */
const NOT_A_READER_ORDER = {
  listDocumentChunks: 'the chunks of one document, ordered by their place in it',
  listExpiredTenantIds: 'a set of identifiers, with no order a reader sees',
  listUsage: 'keyed counters, ordered by their key',
  listQuotas: 'keyed limits, ordered by their key',
  listAdmins: 'one administrator exists, so no order can be read',
  listTenants: 'one permanent website exists per installation, and the listing leaves the demonstrations out, so no order can be read',
};

/** How each listing is filled and read: the writer, the reader, and the identity of a row. */
const LISTINGS = {
  listOverrides: {
    needsTenant: true,
    write: (s, i, t) => s.addOverride(t, { question: `question ${i}?`, answer: `answer ${i}` }),
    read: (s, t) => s.listOverrides(t),
    id: (r) => r.question,
  },
  listDocuments: {
    needsTenant: true,
    write: (s, i, t) => s.addDocument(t, { name: `doc-${i}.txt`, bytes: 10 + i, chunks: [{ text: `chunk ${i} of a document long enough to be kept`, slug: `doc-${i}` }] }),
    read: (s, t) => s.listDocuments(t),
    id: (r) => r.name,
  },
  listConversations: {
    needsTenant: true,
    write: (s, i, t) => s.addConversation(t, { channel: 'widget', question: `turn ${i}?`, answer: `said ${i}`, sources: [], trace: {}, session_id: `sess-${i}`, closed: false }),
    read: (s, t) => s.listConversations(t),
    id: (r) => (Array.isArray(r.turns) ? r.turns[0]?.question : r.question) ?? r.session_id,
  },
  listApiKeys: {
    write: (s, i) => s.createApiKey({ prefix: `pfx${i}`, name: `key-${i}`, key_hash: randomBytes(16).toString('hex'), scope: 'read' }),
    read: (s) => s.listApiKeys(),
    id: (r) => r.name,
  },
  listBlockedDomains: {
    write: (s, i) => s.blockDomain(`blocked-${i}.example`, 'a takedown'),
    read: (s) => s.listBlockedDomains(),
    id: (r) => r.domain ?? r.host,
  },
  listTryLog: {
    write: (s, i) => s.addTryLog({ kind: 'build', host: `tried-${i}.example`, outcome: 'built', code: null }),
    read: (s) => s.listTryLog(0),
    id: (r) => r.host,
  },
};

test('every listing of the store interface is either driven here or excluded with a reason', () => {
  const listings = STORE_METHODS.filter((n) => /^list/.test(n)).sort();
  assert.ok(listings.length > 5, `${listings.length} listings`);
  const covered = [...Object.keys(LISTINGS), ...Object.keys(NOT_A_READER_ORDER)].sort();
  assert.deepEqual(listings, covered.filter((n) => listings.includes(n)).sort());
  assert.deepEqual(listings.filter((n) => !covered.includes(n)), []);
});

// Without a test database this case is skipped with its reason; the gate's Postgres check runs it with skips refused.
test('Postgres is driven beside the file store', { skip: DB ? false : 'TEST_DATABASE_URL is unset: only the file store was driven' }, () => {
  assert.ok(DB);
});

async function freshStores() {
  let now = TIMES[0];
  const clock = () => now;
  const dir = await mkdtemp(join(tmpdir(), 'er-order-'));
  dirs.push(dir);
  const json = new JsonStore({ path: join(dir, 'data', 'everyreply.json'), now: clock, menuSize: 4 });
  await json.init();
  const out = [{ name: 'json', store: json }];
  if (DB) {
    // A schema of its own per run, as the conformance suite takes one.
    const schema = 'qa_' + randomBytes(6).toString('hex');
    const admin = new pg.Client({ connectionString: DB });
    await admin.connect();
    try { await ensurePgcrypto(admin); await admin.query(`CREATE SCHEMA ${schema}`); } finally { await admin.end(); }
    schemas.push(schema);
    const pgs = new PgStore({ pool: { connectionString: DB, options: `-c search_path=${schema}`, max: 6 }, now: clock, menuSize: 4 });
    await pgs.init();
    out.push({ name: 'postgres', store: pgs });
  }
  return { stores: out, at: (ms) => { now = ms; } };
}

for (const [name, L] of Object.entries(LISTINGS)) {
  test(`${name}: the file store and Postgres return one order, and it follows the times`, async () => {
    const { stores, at } = await freshStores();
    try {
      const orders = [];
      for (const { name: which, store } of stores) {
        let tenant = null;
        if (L.needsTenant) {
          at(TIMES[0]);
          tenant = (await store.createTenant({ name: 'bakery', site_url: 'https://www.bakery.example/' })).row.id;
        }
        const written = [];
        for (const [i, ms] of TIMES.entries()) {
          at(ms);
          const r = await L.write(store, i, tenant, ms);
          assert.ok(r, `${which}: ${name} wrote nothing at ${new Date(ms).toISOString()}`);
          written.push(i);
        }
        const rows = await L.read(store, tenant);
        assert.equal(rows.length, TIMES.length, `${which}: ${name} listed ${rows.length} of ${TIMES.length}`);
        orders.push({ which, ids: rows.map((r) => L.id(r)) });
      }
      const [first, ...rest] = orders;
      for (const other of rest) {
        assert.deepEqual(other.ids, first.ids, `${name}: ${other.which} and ${first.which} disagree on the order`);
      }
      // The order follows the times, in one direction or the other.
      const written = TIMES.map((_, i) => i);
      const byWrite = first.ids.map((id) => written.find((i) => String(id).includes(String(i))));
      assert.deepEqual(byWrite.filter((x) => x === undefined), [], `${name}: a listed row cannot be matched to a write: ${JSON.stringify(first.ids)}`);
      const up = byWrite.every((v, i, a) => i === 0 || a[i - 1] < v);
      const down = byWrite.every((v, i, a) => i === 0 || a[i - 1] > v);
      assert.ok(up || down, `${name}: the order follows neither direction of the times: ${JSON.stringify(byWrite)}`);
    } finally {
      for (const { store } of stores) await store.close();
    }
  });
}

test('the temporary folders and schemas are removed', async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
  if (DB && schemas.length) {
    const admin = new pg.Client({ connectionString: DB });
    await admin.connect();
    try { for (const s of schemas) await admin.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`); } finally { await admin.end(); }
  }
  assert.ok(true);
});
