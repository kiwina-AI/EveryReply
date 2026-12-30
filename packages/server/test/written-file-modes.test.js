// Every file the product writes holds personal data or secrets: after a session
// that writes the store, an upload and a curated answer's attachment, no file
// or folder under the data folder is readable by anyone but its owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { answerApp, multipart } from './helpers/answer-app.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);

async function walk(dir, out = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    out.push(p);
    if (e.isDirectory()) await walk(p, out);
  }
  return out;
}

test('no file or folder the product writes is readable by group or others', async () => {
  const a = await answerApp();
  try {
    const m = multipart({}, [{ name: 'a.png', bytes: PNG, type: 'image/png' }]);
    assert.equal((await a.inject({ method: 'POST', url: `/api/tenants/${a.site.id}/upload`, headers: m.headers, payload: m.payload })).statusCode, 200);
    await a.store.patchSettings({ visitor_questions_per_day: 3 });
    await a.ctx.answers?.settled?.();
    const paths = await walk(a.dir);
    assert.ok(paths.some((p) => p.endsWith('store.json')) && paths.some((p) => p.includes('uploads')), 'nothing written');
    const open = [];
    for (const p of paths) {
      const mode = (await stat(p)).mode & 0o777;
      if (mode & 0o077) open.push(`${p.slice(a.dir.length)} ${mode.toString(8)}`);
    }
    assert.deepEqual(open, []);
  } finally { await a.close(); }
});
