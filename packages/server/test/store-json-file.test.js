// The JSON store's file: opening rules, upgrade backfill, prototype-named keys,
// serialised atomic writes, recovery from a failed write and write economy.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, stat, readdir, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonStore } from '../src/store/json-store.js';
import { openStore } from '../src/store/index.js';
import { readConfig } from '../../core/src/config.js';
import { writeAtomic } from '../src/util/atomic-write.js';

const dirs = [];
after(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }); });
async function dir() { const d = await mkdtemp(join(tmpdir(), 'er-json-')); dirs.push(d); return d; }
const read = async (p) => JSON.parse(await readFile(p, 'utf8'));

/** A writer that counts writes and how many run at once. */
function countingWriter() {
  const w = { writes: 0, active: 0, most: 0, fail: 0 };
  w.write = async (path, data, o) => {
    w.active++; w.most = Math.max(w.most, w.active);
    try {
      await new Promise((r) => setTimeout(r, 1));
      if (w.fail > 0) { w.fail--; throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); }
      w.writes++;
      await writeAtomic(path, data, o);
    } finally { w.active--; }
  };
  return w;
}

test('a missing file is a new installation: private folders and a private file are created', async () => {
  const d = await dir();
  const path = join(d, 'a', 'b', 'everyreply.json');
  const s = new JsonStore({ path });
  await s.init();
  assert.equal((await stat(join(d, 'a'))).mode & 0o777, 0o700);
  assert.equal((await stat(join(d, 'a', 'b'))).mode & 0o777, 0o700);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.deepEqual(Object.keys(await read(path)).sort(), ['admins', 'api_keys', 'blocked_domains', 'quotas', 'secrets', 'settings', 'tenants', 'usage']);
  await s.close();
});

test('a file that cannot be parsed or read stops the start and is never replaced', async () => {
  const d = await dir();
  const path = join(d, 'everyreply.json');
  for (const text of ['{"tenants": {', '', '[]', 'null']) {
    await writeFile(path, text);
    await assert.rejects(new JsonStore({ path }).init());
    assert.equal(await readFile(path, 'utf8'), text);
  }
  await rm(path);
  await mkdir(path);
  await assert.rejects(new JsonStore({ path }).init());
  assert.deepEqual((await readdir(d)).filter((n) => n.endsWith('.tmp')), []);
});

test('an old file is upgraded in place once: every documented backfill, then no further write', async () => {
  const d = await dir();
  const path = join(d, 'everyreply.json');
  const site = '3f1c2a9e-0000-4000-8000-000000000001';
  await writeFile(path, JSON.stringify({
    tenants: { [site]: { id: site, name: 'shop', site_url: 'https://shop.example.com/', created_at: '2026-01-15T09:30:00.000Z',
      overrides: Array.from({ length: 6 }, (_, i) => ({ question: `Q${i}`, answer: 'A' })), conversations: 'bad' } },
    admins: {}, usage: { global: 5 },
  }));
  const w = countingWriter();
  const s = new JsonStore({ path, menuSize: 4, write: w.write });
  await s.init();
  assert.equal(w.writes, 1);
  const t = (await read(path)).tenants[site];
  assert.deepEqual([t.retention_days, t.enabled, t.bot_title, t.greeting, t.hours, t.expires_at, t.indexed_at],
    [30, true, '', '', null, null, '2026-01-15T09:30:00.000Z']);
  assert.deepEqual([t.docs, t.conversations, t.site_index, t.excludes, t.site_links], [[], [], [], [], []]);
  assert.deepEqual(t.overrides.map((o) => o.in_menu), [true, true, true, true, false, false]);
  assert.ok(t.overrides.every((o) => typeof o.id === 'string' && o.hits === 0));
  const listed = await s.listOverrides(site);
  assert.equal((await s.updateOverride(site, listed[5].id, { answer: 'B' })).answer, 'B', 'an upgraded row is addressable');
  assert.equal(w.writes, 2);
  await s.close();
  const w2 = countingWriter();
  const again = new JsonStore({ path, menuSize: 4, write: w2.write });
  await again.init();
  assert.equal(w2.writes, 0, 'an upgraded file is not written again at start');
  assert.deepEqual((await again.listOverrides(site)).map((o) => o.in_menu), [true, true, true, true, false, false]);
  await again.close();
});

test('keys named after members of the language are ordinary keys and reach no other object', async () => {
  const d = await dir();
  const path = join(d, 'everyreply.json');
  await writeFile(path, '{"tenants":{"__proto__":{"id":"x"}},"secrets":{"constructor":"c","__proto__":{"polluted":"yes"}},' +
    '"settings":{"toString":"t"},"quotas":{"__proto__":{"amount":1}},"usage":{"__proto__":{"life":{"calls":1}}},' +
    '"blocked_domains":{"constructor":{"reason":"abuse","created_at":"2026-01-15T09:30:00.000Z"}}}');
  const s = new JsonStore({ path });
  await s.init();
  assert.equal(await s.getSecret('constructor'), 'c');
  assert.equal(await s.getSecret('polluted'), null);
  assert.equal(await s.getTenant('__proto__'), null);
  assert.equal((await s.getSettings()).toString, 't');
  assert.equal(await s.isBlocked('constructor'), true);
  assert.equal(await s.isBlocked('hasOwnProperty'), false);
  assert.equal(/** @type {any} */ ({}).polluted, undefined);
  assert.equal((await s.getUsage('__proto__', 'life')).calls, 1);
  await s.close();
});

test('writes never overlap, each snapshots the state at its turn, and the file ends with every change', async () => {
  const d = await dir();
  const path = join(d, 'everyreply.json');
  const w = countingWriter();
  const s = new JsonStore({ path, write: w.write });
  await s.init();
  const t = (await s.createTenant({ name: 'x', site_url: 'https://shop.example.com/' })).row;
  await Promise.all(Array.from({ length: 50 }, (_, i) => s.addConversation(t.id, { question: `q${i}`, answer: 'a' })));
  assert.equal(w.most, 1);
  assert.ok(w.writes < 50, 'queued changes share a write');
  assert.equal((await read(path)).tenants[t.id].conversations.length, 50);
  await s.close();
});

test('a failed write is reported, its change is not kept, and the next write succeeds', async () => {
  const d = await dir();
  const path = join(d, 'everyreply.json');
  const w = countingWriter();
  const s = new JsonStore({ path, write: w.write });
  await s.init();
  await s.patchSettings({ a: '1' });
  w.fail = 1;
  await assert.rejects(s.patchSettings({ b: '2' }), /disk full/);
  assert.equal((await s.getSettings()).b, undefined);
  await s.patchSettings({ c: '3' });
  assert.deepEqual((await read(path)).settings, { a: '1', c: '3' });
  assert.deepEqual((await readdir(d)).filter((n) => n.endsWith('.tmp')), []);
  await s.close();
});

test('a turn is on disk when its write completes, even kept forever; idle purges and key uses do not write', async () => {
  const d = await dir();
  const path = join(d, 'everyreply.json');
  let now = Date.UTC(2026, 0, 15);
  const w = countingWriter();
  const s = new JsonStore({ path, write: w.write, now: () => now });
  await s.init();
  const t = (await s.createTenant({ name: 'x', site_url: 'https://shop.example.com/' })).row;
  await s.setRetention(t.id, null);
  await s.addConversation(t.id, { question: 'q', answer: 'a' });
  assert.equal((await read(path)).tenants[t.id].conversations.length, 1);
  await s.createApiKey({ prefix: '0123456789ab', name: 'k', key_hash: 'h', scope: 'full' });
  const before = w.writes;
  assert.deepEqual(await s.purgeConversations(), { purged: 0, files: [] });
  await s.touchApiKey('0123456789ab');
  now += 30_000;
  await s.touchApiKey('0123456789ab');
  await s.pruneUsage('visitor:', '2026-01-13');
  assert.equal(w.writes, before + 1);
  await s.close();
});

test('a value already read is never changed by a later store change or by the caller', async () => {
  const d = await dir();
  const s = new JsonStore({ path: join(d, 'everyreply.json') });
  await s.init();
  const t = (await s.createTenant({ name: 'x', site_url: 'https://shop.example.com/', site_index: [{ url: 'https://shop.example.com/' }] })).row;
  await s.setSecret('setup_token', 'tok');
  const a = (await s.claimSetup({ secret: 'tok', expires: Date.now() + 60_000 }, { email: 'a@example.com', sso_provider: 'google', sso_subject: 's' })).row;
  const read1 = await s.getTenant(t.id);
  read1.site_index.push({ url: 'https://shop.example.com/x' });
  assert.equal((await s.getTenant(t.id)).site_index.length, 1);
  const before = await s.getAdmin(a.id);
  await s.unlinkAdminSso(a.id);
  assert.equal(before.sso_provider, 'google');
  await s.close();
});

test('openStore picks the JSON file when DATABASE_URL is blank, at JSON_STORE_PATH', async () => {
  const d = await dir();
  const path = join(d, 'data', 'store.json');
  for (const blank of [undefined, '', '   ']) {
    const { config } = readConfig({ DATABASE_URL: blank, JSON_STORE_PATH: path });
    const s = await openStore(config);
    assert.equal(s.kind, 'json');
    await s.close();
    assert.ok((await stat(path)).isFile());
  }
});

test('a partly migrated menu never holds more than the menu size: answers already in it keep their place', async () => {
  const { backfill, emptyState } = await import('../src/store/json-file.js');
  const doc = emptyState();
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  doc.tenants = { [id]: { id, overrides: [
    { question: 'a' }, { question: 'b' }, { question: 'c', in_menu: true }, { question: 'd', in_menu: true }, { question: 'e' }, { question: 'f' },
  ] } };
  backfill(doc, 4);
  const menu = doc.tenants[id].overrides.filter((o) => o.in_menu).map((o) => o.question);
  assert.equal(menu.length, 4);
  assert.deepEqual(menu, ['a', 'b', 'c', 'd']);
});
