// A file that replaces a stored file is counted against the site's room once:
// the file it replaces leaves with it, so an operator at the site's bound can
// always replace a curated answer's attachment with one no larger.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import fc from 'fast-check';
import { sitesApp, as, addSite, multipart, PNG_1PX } from '../../../packages/server/test/helpers/sites-app.js';
import { uploadRoom } from '../../../packages/server/src/sites/upload-room.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const req = (a, method, url, payload) => a.inject({ method, url, headers: as(a, 'full'), payload });

/** A site whose room for uploads is a few hundred bytes, as the bakery's installation may be set. */
const tightApp = (max) => sitesApp({ env: { UPLOAD_SITE_MAX_BYTES: String(max) } });

test('an attachment at the site bound can be replaced by one no larger', async () => {
  const a = await tightApp(1024);
  try {
    const id = await addSite(a);
    const o = (await req(a, 'POST', `/api/tenants/${id}/overrides`, { question: 'Do you have a menu?', answer: 'The menu is attached.' })).json();
    const url = `/api/tenants/${id}/overrides/${o.id}/attachment`;
    const put = (file) => { const m = multipart({}, file); return a.inject({ method: 'POST', url, headers: { ...as(a, 'full'), ...m.headers }, payload: m.payload }); };
    const big = Buffer.concat([Buffer.from('%PDF-1.4 '), Buffer.alloc(900, 0x20)]);
    const first = await put({ name: 'menu.pdf', bytes: big });
    assert.equal(first.statusCode, 200, `a file close to the site bound is stored (${first.body})`);
    const second = await put({ name: 'menu-december.pdf', bytes: big });
    assert.equal(second.statusCode, 200, `replacing the attachment was refused: ${second.body}`);
    assert.equal(second.json().attachment.size, big.length, 'the replacement was not stored whole');
    assert.deepEqual(await a.files(), [second.json().attachment.id], 'the file replaced is still on disk');
  } finally { await a.close(); }
});

test('a replacement larger than the room left is still refused', async () => {
  const a = await tightApp(1024);
  try {
    const id = await addSite(a);
    const o = (await req(a, 'POST', `/api/tenants/${id}/overrides`, { question: 'Do you have a menu?', answer: 'The menu is attached.' })).json();
    const url = `/api/tenants/${id}/overrides/${o.id}/attachment`;
    const put = (file) => { const m = multipart({}, file); return a.inject({ method: 'POST', url, headers: { ...as(a, 'full'), ...m.headers }, payload: m.payload }); };
    assert.equal((await put({ name: 'small.png', bytes: PNG_1PX })).statusCode, 200);
    const over = await put({ name: 'huge.pdf', bytes: Buffer.concat([Buffer.from('%PDF-1.4 '), Buffer.alloc(2048, 0x20)]) });
    assert.equal(over.json().code, 'uploads_paused', `a file over the site bound is refused (${over.body})`);
  } finally { await a.close(); }
});

test('the room is measured as the stored bytes, less what the file replaces, plus the file', async () => {
  const MAX = 1000;
  const config = { UPLOAD_SITE_MAX_BYTES: MAX, UPLOAD_DISK_RESERVE_PERCENT: 0 };
  const statfsOf = async () => ({ bavail: 1_000_000, blocks: 1_000_000, bsize: 4096 });
  await fc.assert(fc.asyncProperty(
    fc.integer({ min: 0, max: 2000 }), fc.integer({ min: 0, max: 2000 }), fc.integer({ min: 1, max: 2000 }),
    async (stored, replaces, size) => {
      const store = { uploadBytes: async () => stored };
      const room = await uploadRoom({ dir: '/tmp', siteId: 'bakery', size, config, store, replaces, statfsOf });
      assert.equal(room, stored - replaces + size <= MAX,
        `stored ${stored}, replacing ${replaces}, adding ${size}: the room was answered ${room}`);
    },
  ), { numRuns: 300 });
});

test('every caller that replaces a stored file names the size it replaces', () => {
  const bad = [];
  const dir = join(ROOT, 'packages/server/src/routes');
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.js')) continue;
    const text = readFileSync(join(dir, name), 'utf8');
    const path = relative(ROOT, join(dir, name)).split('\\').join('/');
    if (!/uploadRoom\(/.test(text)) continue;
    // A route that reads the stored row before writing is replacing what the row points at.
    const replacesAFile = /getOverride\(|attachment\?\./.test(text);
    if (replacesAFile && !/replaces/.test(text)) bad.push(path);
  }
  assert.deepEqual(bad, [], 'a route replaces a stored file and counts the file it replaces against the site');
});
