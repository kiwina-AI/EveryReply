// Every route that writes a file on request asks the disk reserve first: the
// subjects are every route module that calls writeUpload, found by search.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceFiles } from './helpers/source.js';
import { diskRoom } from '../src/sites/upload-room.js';

const WRITES = /\bwriteUpload\(/;
const ASKS = /\b(diskRoom|uploadRoom)\(/;

test('every route that writes an uploaded file asks the disk reserve first', () => {
  assert.ok(WRITES.test('const id = await writeUpload(dir, bytes);') && ASKS.test('if (!await diskRoom({ dir }))'), 'the search cannot see its own specimens');
  const writers = sourceFiles().filter((f) => f.path.includes('/src/routes/') && WRITES.test(f.text));
  assert.ok(writers.length >= 2, `${writers.length} writers`);
  for (const f of writers) {
    const text = f.text;
    for (let i = text.search(WRITES); i >= 0; i = (() => { const j = text.slice(i + 1).search(WRITES); return j < 0 ? -1 : i + 1 + j; })()) {
      const before = text.slice(Math.max(0, i - 600), i);
      assert.ok(ASKS.test(before), `${f.path}: a write with no reserve check before it`);
    }
  }
});

test('the reserve refuses a write that would leave less than the reserved share free', async () => {
  const statfsOf = async () => ({ blocks: 1000, bsize: 1000, bavail: 120 });
  const config = { UPLOAD_DISK_RESERVE_PERCENT: 10 };
  assert.equal(await diskRoom({ dir: '/x', size: 10_000, config, statfsOf }), true);
  assert.equal(await diskRoom({ dir: '/x', size: 30_000, config, statfsOf }), false);
});

test('a disk that cannot be measured refuses the file; a folder not made yet is measured on its parent', async () => {
  const { diskRoom } = await import('../src/sites/upload-room.js');
  const config = { UPLOAD_DISK_RESERVE_PERCENT: 5 };
  const roomy = { bavail: 900, blocks: 1000, bsize: 4096 };
  const asked = [];
  const missingThenParent = async (d) => { asked.push(d); if (d.endsWith('/not-yet')) throw Object.assign(new Error('no'), { code: 'ENOENT' }); return roomy; };
  assert.equal(await diskRoom({ dir: '/data/not-yet', size: 10, config, statfsOf: missingThenParent }), true);
  assert.deepEqual(asked, ['/data/not-yet', '/data']);
  for (const code of ['EACCES', 'EIO', undefined]) {
    const failing = async () => { throw Object.assign(new Error('no'), { code }); };
    assert.equal(await diskRoom({ dir: '/data/u', size: 10, config, statfsOf: failing }), false, String(code));
  }
});

test('nothing that can fail stands between writing an uploaded file and the cleanup that removes it', () => {
  const writers = sourceFiles().filter((f) => f.path.includes('/src/routes/') && WRITES.test(f.text));
  assert.ok(writers.length >= 2, 'no subjects found');
  assert.ok(/\bawait\b/.test('x = await y;\n') && !/\bawait\b/.test('const a = { id };\nlet r = null;\n'), 'the search cannot see its own specimens');
  for (const f of writers) {
    for (const m of f.text.matchAll(/await writeUpload\([^)]*\);/g)) {
      const after = f.text.slice(m.index + m[0].length);
      const between = after.slice(0, after.indexOf('try {'));
      assert.ok(after.includes('try {') && !/\bawait\b/.test(between), `${f.path}: an await between the file write and its cleanup`);
    }
  }
});

test('the files a site keeps count toward its limit whoever stored them, a visitor or a curated answer', async () => {
  const { sitesApp, addSite, multipart, as } = await import('./helpers/sites-app.js');
  const a = await sitesApp({ env: { UPLOAD_SITE_MAX_BYTES: '3000', MAX_UPLOAD_BYTES: '2048' } });
  try {
    const id = await addSite(a);
    const add = async () => (await a.inject({ method: 'POST', url: `/api/tenants/${id}/overrides`, headers: as(a, 'full'), payload: { question: 'q', answer: 'a' } })).json();
    const attach = async (oid) => {
      const f = multipart({}, { name: 'menu.txt', bytes: Buffer.alloc(1600, 0x61) });
      return a.inject({ method: 'POST', url: `/api/tenants/${id}/overrides/${oid}/attachment`, headers: { ...as(a, 'full'), ...f.headers }, payload: f.payload });
    };
    const first = await attach((await add()).id);
    assert.equal(first.statusCode, 200);
    assert.equal(await a.store.uploadBytes(id), 1600);
    const second = await attach((await add()).id);
    assert.equal(second.statusCode, 503, 'past the site limit a curated attachment is refused too');
    assert.equal(second.json().code, 'uploads_paused');
  } finally { await a.close(); }
});
