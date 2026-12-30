// Class-wide tests over every site route found in the route table: each
// write runs against a concurrent deletion of its site, malformed input
// is refused with no write, every lesser credential is refused, and
// every delete path leaves no file whose row is gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { sitesApp, as, addSite, siteRoutes, multipart, PNG_1PX } from './helpers/sites-app.js';
import { newId } from '../../core/src/ids.js';
import { FILE_RETURNING } from '../src/store/interface.js';
import { retentionSweep } from '../src/jobs/retention-sweep.js';

/** A site with one answer (with a file), one document and one turn (with a file). */
async function furnished(a) {
  const id = await addSite(a);
  const o = (await a.inject({ method: 'POST', url: `/api/tenants/${id}/overrides`, headers: as(a, 'full'), payload: { question: 'q', answer: 'a' } })).json();
  const m = multipart({}, { name: 'menu.png', bytes: PNG_1PX });
  await a.inject({ method: 'POST', url: `/api/tenants/${id}/overrides/${o.id}/attachment`, headers: { ...as(a, 'full'), ...m.headers }, payload: m.payload });
  const d = multipart({}, { name: 'notes.txt', bytes: Buffer.from('Opening hours of the bakery are nine to five on every weekday.') });
  const doc = (await a.inject({ method: 'POST', url: `/api/tenants/${id}/docs`, headers: { ...as(a, 'full'), ...d.headers }, payload: d.payload })).json();
  await mkdir(a.uploads, { recursive: true });
  const fid = newId();
  await writeFile(join(a.uploads, fid), 'visitor file');
  const turn = (await a.store.addConversation(id, { question: 'q', answer: 'a', session_id: 's1', attachment: { id: fid, name: 'v.txt', mime: 'text/plain', inline: false, size: 12 } })).row;
  return { id, oid: o.id, docId: doc.id, cid: 's1', turnId: turn.id };
}

const path = (url, f) => url.replace(':id', f.id).replace(':oid', f.oid).replace(':docId', f.docId).replace(':cid', f.cid);
const json = (body) => () => ({ payload: body });
const file = (name, bytes) => () => { const m = multipart({}, { name, bytes }); return { payload: m.payload, headers: m.headers }; };

/** One valid request per site write route; a new route must be added here. */
const WRITES = {
  'POST /api/tenants/:id/reindex': json(undefined),
  'POST /api/tenants/:id/excludes': json({ excludes: ['/page-1'] }),
  'POST /api/tenants/:id/page-limit': json({ limit: 3 }),
  'DELETE /api/tenants/:id': json(undefined),
  'POST /api/tenants/:id/retention': json({ retention_days: 0 }),
  'POST /api/tenants/:id/enabled': json({ enabled: false }),
  'POST /api/tenants/:id/hours': json({ hours: null }),
  'POST /api/tenants/:id/greeting': json({ greeting: 'Hello' }),
  'POST /api/tenants/:id/name': json({ name: 'Example Shop' }),
  'POST /api/tenants/:id/title': json({ bot_title: 'Ask us' }),
  'POST /api/tenants/:id/appearance': json({ accent: '#0066d6', position: 'left' }),
  'POST /api/tenants/:id/bubble-image': json({ image: PNG_1PX.toString('base64') }),
  'POST /api/tenants/:id/overrides': json({ question: 'new', answer: 'answer' }),
  'PATCH /api/tenants/:id/overrides/:oid/menu': json({ in_menu: false }),
  'PATCH /api/tenants/:id/overrides/:oid': json({ answer: 'changed' }),
  'DELETE /api/tenants/:id/overrides/:oid': json(undefined),
  'POST /api/tenants/:id/overrides/:oid/attachment': file('b.png', PNG_1PX),
  'DELETE /api/tenants/:id/overrides/:oid/attachment': json(undefined),
  'DELETE /api/tenants/:id/conversations/:cid': json(undefined),
  'POST /api/tenants/:id/docs': file('more.txt', Buffer.from('More text about the bakery and its sourdough loaves for the assistant.')),
  'DELETE /api/tenants/:id/docs/:docId': json(undefined),
  'POST /api/tenants/:id/attention': json({ key: 'capped:1' }),
};

/** Wrong shapes per write route; each must answer 4xx and write nothing. */
const MALFORMED = {
  'POST /api/tenants/:id/excludes': [[], 'x', { excludes: '*' }],
  'POST /api/tenants/:id/page-limit': [[], { limit: '' }, { limit: ' ' }, { limit: true }, { limit: {} }, { limit: -3 }],
  'POST /api/tenants/:id/retention': [[], { retention_days: '' }, { retention_days: '  ' }, { retention_days: [] }, {}],
  'POST /api/tenants/:id/enabled': [[], { enabled: 'true' }, { enabled: 1 }, {}],
  'POST /api/tenants/:id/hours': [[], {}, { hours: 'x' }, { hours: [] }, { hours: { windows: [{ day: 9, start: '09:00', end: '10:00' }] } }],
  'POST /api/tenants/:id/greeting': [[], 'x', { greeting: 5 }, { greeting: {} }],
  'POST /api/tenants/:id/name': [[], { name: 5 }, { name: ['x'] }],
  'POST /api/tenants/:id/title': [[], { bot_title: false }],
  'POST /api/tenants/:id/appearance': [[], {}, { accent: 5, position: 'left' }, { accent: '#0066d6', position: ' ' }],
  'POST /api/tenants/:id/bubble-image': [[], {}, { image: 5 }, { image: '' }, { image: '   ' }],
  'POST /api/tenants/:id/overrides': [[], {}, { question: ' ', answer: 'a' }, { question: 'q', answer: 5 }, { question: ['q'], answer: 'a' }],
  'PATCH /api/tenants/:id/overrides/:oid': [[], {}, { question: 5 }, { answer: '  ' }],
  'POST /api/tenants/:id/attention': [[], {}, { key: '   ' }, { key: 5 }],
};

/** GET routes the contract answers with an empty list for an unknown site. */
const EMPTY_ON_UNKNOWN = new Set(['/api/tenants/:id/overrides', '/api/tenants/:id/docs', '/api/tenants/:id/conversations']);

const snapshot = async (a, id) => JSON.stringify({ t: await a.store.getTenant(id), o: await a.store.listOverrides(id), d: await a.store.listDocuments(id), c: await a.store.listConversations(id), s: await a.store.getSettings() });

test('every site write route is registered through siteRoute and has a request in this table', async () => {
  const a = await sitesApp({ signIn: false });
  try {
    const writes = siteRoutes(a).filter((r) => r.method !== 'GET' && r.url.startsWith('/api/tenants/:id'));
    assert.ok(writes.length >= 20, 'site write routes not found');
    for (const r of writes) {
      assert.equal(r.siteWrite, true, `${r.method} ${r.url} is not a siteRoute`);
      assert.ok(WRITES[`${r.method} ${r.url}`], `${r.method} ${r.url} has no request in WRITES`);
    }
  } finally { await a.close(); }
});

test('each site write racing the site deletion leaves no orphan file and no resurrected row', async () => {
  const a = await sitesApp();
  try {
    const writes = siteRoutes(a).filter((r) => r.siteWrite && !(r.method === 'DELETE' && r.url === '/api/tenants/:id'));
    for (const r of writes) {
      for (const delay of [0, 1, 5]) {
        const f = await furnished(a);
        const x = WRITES[`${r.method} ${r.url}`]();
        const write = a.inject({ method: r.method, url: path(r.url, f), headers: { ...as(a, 'full'), ...(x.headers ?? {}) }, payload: x.payload });
        const del = new Promise((res) => setTimeout(res, delay)).then(() => a.inject({ method: 'DELETE', url: `/api/tenants/${f.id}`, headers: as(a, 'full') }));
        const [w, d] = await Promise.all([write, del]);
        await a.idle();
        const label = `${r.method} ${r.url} +${delay}ms`;
        assert.ok(w.statusCode < 500, `${label}: ${w.statusCode} ${w.body}`);
        assert.equal(d.statusCode, 200, label);
        assert.equal(await a.store.getTenant(f.id), null, `${label}: row resurrected`);
        assert.equal((await a.store.listTenants()).length, 0, label);
        assert.deepEqual(await a.files(), [], `${label}: orphan file`);
      }
    }
  } finally { await a.close(); }
});

test('concurrent writes to one site lose no update', async () => {
  const a = await sitesApp();
  try {
    const f = await furnished(a);
    const go = (key) => { const [m, u] = key.split(' '); const x = WRITES[key](); return a.inject({ method: m, url: path(u, f), headers: { ...as(a, 'full'), ...(x.headers ?? {}) }, payload: x.payload }); };
    const keys = ['POST /api/tenants/:id/reindex', 'POST /api/tenants/:id/excludes', 'POST /api/tenants/:id/page-limit', 'POST /api/tenants/:id/enabled',
      'POST /api/tenants/:id/greeting', 'POST /api/tenants/:id/name', 'POST /api/tenants/:id/title', 'POST /api/tenants/:id/appearance',
      'POST /api/tenants/:id/bubble-image', 'POST /api/tenants/:id/overrides', 'PATCH /api/tenants/:id/overrides/:oid', 'POST /api/tenants/:id/attention'];
    const rs = await Promise.all(keys.map(go));
    rs.forEach((r, i) => assert.equal(r.statusCode, 200, `${keys[i]}: ${r.body}`));
    await a.idle();
    const s = await a.store.getTenant(f.id);
    assert.deepEqual([s.excludes, s.search_limit, s.enabled, s.greeting, s.name, s.bot_title, s.accent_color, s.widget_position, typeof s.bubble_image, s.dismissed.includes('capped:1')],
      [['/page-1'], 3, false, 'Hello', 'Example Shop', 'Ask us', '#0066d6', 'left', 'string', true]);
    assert.ok(s.site_index.length >= 5 && s.site_index.every((e) => e.title), 'catalogue whole and titled');
    const os = await a.store.listOverrides(f.id);
    assert.deepEqual(os.map((o) => o.answer).sort(), ['answer', 'changed']);
  } finally { await a.close(); }
});

test('malformed input to every route answers 4xx and writes nothing', async () => {
  const a = await sitesApp();
  try {
    const f = await furnished(a);
    const all = siteRoutes(a).filter((r) => r.url.includes(':id'));
    for (const r of all) {
      for (const bad of ['not-a-uuid', '0', 'constructor', '__proto__', 'toString', `${f.id}x`]) {
        const before = await snapshot(a, f.id);
        const res = await a.inject({ method: r.method, url: r.url.replace(':id', bad).replace(':oid', f.oid).replace(':docId', f.docId).replace(':cid', f.cid), headers: as(a, 'full'), payload: r.method === 'GET' || r.method === 'DELETE' ? undefined : {} });
        const emptyList = r.method === 'GET' && res.statusCode === 200 && EMPTY_ON_UNKNOWN.has(r.url);
        assert.ok(emptyList || (res.statusCode >= 400 && res.statusCode < 500), `${r.method} ${r.url} with id ${bad}: ${res.statusCode}`);
        assert.equal(await snapshot(a, f.id), before, `${r.method} ${r.url} with id ${bad} wrote`);
      }
    }
    const subIds = siteRoutes(a).filter((r) => /:(oid|docId|cid)/.test(r.url));
    for (const r of subIds) {
      for (const bad of ['constructor', '__proto__', '0', newId()]) {
        const before = await snapshot(a, f.id);
        const res = await a.inject({ method: r.method, url: r.url.replace(':id', f.id).replace(/:(oid|docId|cid)/, bad), headers: as(a, 'full'), payload: r.method === 'GET' || r.method === 'DELETE' ? undefined : { in_menu: true, answer: 'x' } });
        assert.ok(res.statusCode >= 400 && res.statusCode < 500, `${r.method} ${r.url} with ${bad}: ${res.statusCode}`);
        assert.equal(await snapshot(a, f.id), before, `${r.method} ${r.url} with ${bad} wrote`);
      }
    }
    for (const [key, bodies] of Object.entries(MALFORMED)) {
      const [m, u] = key.split(' ');
      for (const b of bodies) {
        const before = await snapshot(a, f.id);
        const res = await a.inject({ method: m, url: path(u, f), headers: { ...as(a, 'full'), 'content-type': 'application/json' }, payload: JSON.stringify(b) });
        assert.ok(res.statusCode >= 400 && res.statusCode < 500, `${key} ${JSON.stringify(b)}: ${res.statusCode} ${res.body}`);
        assert.equal(await snapshot(a, f.id), before, `${key} ${JSON.stringify(b)} wrote`);
      }
    }
    for (const key of Object.keys(WRITES)) {
      const [m, u] = key.split(' ');
      if (m === 'DELETE' || u.endsWith('attachment') || u.endsWith('/docs')) continue;
      const res = await a.inject({ method: m, url: path(u, f), headers: { ...as(a, 'full'), 'content-type': 'application/json' }, payload: '{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}}}' });
      assert.ok(res.statusCode < 500, `${key}: ${res.statusCode}`);
      assert.equal(/** @type {any} */ ({}).polluted, undefined, key);
    }
  } finally { await a.close(); }
});

test('every route refuses each lesser credential', async () => {
  const a = await sitesApp();
  try {
    const f = await furnished(a);
    for (const r of siteRoutes(a)) {
      const url = path(r.url, f);
      const anon = await a.inject({ method: r.method, url });
      if (r.access === 'auth') assert.equal(anon.statusCode, 401, `${r.method} ${r.url} anonymous`);
      else assert.notEqual(anon.statusCode, 401, `${r.method} ${r.url} is public`);
      const read = await a.inject({ method: r.method, url, headers: as(a, 'read') });
      if (r.method === 'GET') assert.ok(![401, 403].includes(read.statusCode), `${r.method} ${r.url} read key`);
      else assert.deepEqual([read.statusCode, read.json().code], [403, 'read_only_key'], `${r.method} ${r.url} read key`);
      const forged = await a.inject({ method: r.method, url, headers: { authorization: 'Bearer er_000000000000_forged' } });
      if (r.access === 'auth') assert.equal(forged.statusCode, 401, `${r.method} ${r.url} forged key`);
    }
  } finally { await a.close(); }
});

test('every delete path leaves no file whose row is gone', async () => {
  const a = await sitesApp();
  try {
    const named = async (id) => {
      const out = new Set();
      for (const o of await a.store.listOverrides(id)) if (o.attachment) out.add(o.attachment.id);
      for (const c of await a.store.listConversations(id, { limit: 5000 })) if (c.attachment) out.add(c.attachment.id);
      return out;
    };
    const check = async (id, label) => {
      const rows = id ? await named(id) : new Set();
      for (const f of await a.files()) assert.ok(rows.has(f), `${label}: file ${f} has no row`);
    };
    /** Store method -> the route or job that calls it, exercised here. */
    const scenarios = {
      setOverrideAttachment: async (f) => {
        const m = multipart({}, { name: 'b.png', bytes: PNG_1PX });
        await a.inject({ method: 'POST', url: `/api/tenants/${f.id}/overrides/${f.oid}/attachment`, headers: { ...as(a, 'full'), ...m.headers }, payload: m.payload });
        await check(f.id, 'replace');
        await a.inject({ method: 'DELETE', url: `/api/tenants/${f.id}/overrides/${f.oid}/attachment`, headers: as(a, 'full') });
        return f.id;
      },
      deleteOverride: async (f) => { await a.inject({ method: 'DELETE', url: `/api/tenants/${f.id}/overrides/${f.oid}`, headers: as(a, 'full') }); return f.id; },
      deleteConversation: async (f) => { await a.inject({ method: 'DELETE', url: `/api/tenants/${f.id}/conversations/${f.cid}`, headers: as(a, 'full') }); return f.id; },
      deleteDocument: async (f) => { await a.inject({ method: 'DELETE', url: `/api/tenants/${f.id}/docs/${f.docId}`, headers: as(a, 'full') }); return f.id; },
      setRetention: async (f) => { await new Promise((r) => setTimeout(r, 5)); await a.inject({ method: 'POST', url: `/api/tenants/${f.id}/retention`, headers: as(a, 'full'), payload: { retention_days: 0 } }); return f.id; },
      purgeConversations: async (f) => {
        const r0 = await a.store.setRetention(f.id, 0);
        const { unlinkAfter } = await import('../src/util/unlink-after.js');
        await unlinkAfter(a.uploads, r0.files);
        const fid = newId();
        await writeFile(join(a.uploads, fid), 'kept on write, swept later');
        await a.store.addConversation(f.id, { question: 'q', answer: 'a', attachment: { id: fid, name: 'w.txt', mime: 'text/plain', inline: false, size: 3 } });
        assert.ok((await a.files()).includes(fid), 'an upload under keep-nothing is not deleted on arrival');
        await new Promise((r) => setTimeout(r, 5));
        await retentionSweep(a.ctx, { info() {}, warn() {}, error() {} });
        return f.id;
      },
      deleteTenant: async (f) => { await a.inject({ method: 'DELETE', url: `/api/tenants/${f.id}`, headers: as(a, 'full') }); return null; },
    };
    const elsewhere = new Set(['addConversation', 'pruneExpiredTenants']);
    for (const m of FILE_RETURNING) assert.ok(scenarios[m] || elsewhere.has(m), `delete path ${m} is not exercised`);
    for (const [name, run] of Object.entries(scenarios)) {
      const f = await furnished(a);
      const id = await run(f);
      await check(id, name);
      if (id) await a.inject({ method: 'DELETE', url: `/api/tenants/${id}`, headers: as(a, 'full') });
      assert.deepEqual(await a.files(), [], `${name}: files left after the site went`);
    }
  } finally { await a.close(); }
});

test('every multipart route reads at most its own file limit and refuses a larger body with its own refusal', async () => {
  const { sourceFiles } = await import('./helpers/source.js');
  const { multipartLimit } = await import('../src/http/multipart.js');
  const { loadRouteModules } = await import('../src/http/routes.js');
  const parsers = sourceFiles().filter((f) => f.path.includes('/src/routes/') && /parseMultipart\(/.test(f.text));
  assert.ok(/parseMultipart\(/.test('const p = parseMultipart(req.body, { maxFileBytes: 1 });'), 'the search cannot see its own specimen');
  assert.ok(parsers.length >= 3, 'multipart routes found by search');
  const a = await sitesApp({ env: { MAX_UPLOAD_BYTES: String(1048576) } });
  try {
    const names = new Set(parsers.map((f) => f.path.split('/').pop()));
    const entries = [];
    for (const m of await loadRouteModules()) {
      if (!names.has(m.name)) continue;
      for (const r of m.mod.routes(a.ctx)) if (r.bodyLimit !== undefined) entries.push({ module: m.name, ...r });
    }
    const calls = parsers.reduce((n, f) => n + f.text.split('parseMultipart(').length - 1, 0);
    assert.equal(entries.length, calls, 'one body limit per multipart parse');
    for (const r of entries) {
      assert.equal(typeof r.config?.erTooLarge, 'function', `${r.method} ${r.url} has its own refusal`);
    }
    assert.equal(entries.find((r) => r.url.endsWith('/attachment')).bodyLimit, multipartLimit(1048576));
    const id = await addSite(a);
    const o = (await a.inject({ method: 'POST', url: `/api/tenants/${id}/overrides`, headers: as(a, 'full'), payload: { question: 'q', answer: 'a' } })).json();
    const big = multipart({}, { name: 'big.txt', bytes: Buffer.alloc(11 * 1048576, 0x61) });
    for (const url of [`/api/tenants/${id}/overrides/${o.id}/attachment`, `/api/tenants/${id}/docs`]) {
      const r = await a.inject({ method: 'POST', url, headers: { ...as(a, 'full'), ...big.headers }, payload: big.payload });
      assert.equal(r.statusCode, 413, url);
      assert.equal(r.json().statusCode, undefined, `${url}: the route's own refusal, not the framework's`);
      assert.equal(typeof r.json().error, 'string', url);
    }
    // A route that reads no file reads no larger multipart body than any other body.
    const two = multipart({}, { name: 'two.txt', bytes: Buffer.alloc(2 * 1048576, 0x61) });
    for (const url of ['/api/login', '/api/setup']) {
      const r = await a.inject({ method: 'POST', url, headers: two.headers, payload: two.payload });
      assert.equal(r.statusCode, 413, url);
    }
    const doc = multipart({}, { name: 'doc.txt', bytes: Buffer.from('Opening hours are nine to five. '.repeat(90000)) });
    const kept = await a.inject({ method: 'POST', url: `/api/tenants/${id}/docs`, headers: { ...as(a, 'full'), ...doc.headers }, payload: doc.payload });
    assert.notEqual(kept.statusCode, 413, 'a document under its own limit is read');
  } finally { await a.close(); }
});
