// The figure in an upload refusal is the limit the installation honours, for
// every setting of MAX_UPLOAD_BYTES, above the parser's default as below it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sitesApp, as, addSite, multipart } from './helpers/sites-app.js';
import { t } from '../../core/src/strings.js';

const MiB = 1048576;

for (const mb of [2, 20]) {
  test(`MAX_UPLOAD_BYTES of ${mb} MB: a curated attachment just under it is taken, one just over it is refused with ${mb} MB`, async () => {
    const a = await sitesApp({ env: { MAX_UPLOAD_BYTES: String(mb * MiB) } });
    try {
      const id = await addSite(a);
      const o = (await a.inject({ method: 'POST', url: `/api/tenants/${id}/overrides`, headers: as(a, 'full'), payload: { question: 'q', answer: 'a' } })).json();
      const send = (bytes) => {
        const m = multipart({}, { name: 'menu.txt', bytes: Buffer.alloc(bytes, 0x61) });
        return a.inject({ method: 'POST', url: `/api/tenants/${id}/overrides/${o.id}/attachment`, headers: { ...as(a, 'full'), ...m.headers }, payload: m.payload });
      };
      const under = await send(mb * MiB - 4096);
      assert.equal(under.statusCode, 200, under.body.slice(0, 200));
      const over = await send(mb * MiB + 4096);
      assert.equal(over.statusCode, 413);
      assert.equal(over.json().error, t('api.error.upload.too-large', { mb }));
    } finally { await a.close(); }
  });
}

test('property: the figure in an upload refusal is never 0 and below 1 MB never above the limit, for every MAX_UPLOAD_BYTES', async () => {
  const fc = (await import('fast-check')).default;
  const { limitMb } = await import('../src/http/multipart.js');
  fc.assert(fc.property(fc.integer({ min: 1024, max: 64 * MiB }), (bytes) => {
    const shown = limitMb(bytes);
    assert.ok(shown > 0, `${bytes} bytes shown as ${shown} MB`);
    if (bytes < MiB) {
      assert.ok(shown * MiB <= bytes, `${bytes} bytes shown as ${shown} MB, above the limit`);
      assert.ok(shown * MiB >= bytes * 0.9 - 1e-6, `${bytes} bytes shown as ${shown} MB, far below the limit`);
    } else {
      assert.equal(shown, Math.round(bytes / MiB));
    }
  }), { numRuns: 2000 });
});

test('every upload refusal names its limit through the one figure rule', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = new URL('../src/routes/', import.meta.url);
  const routes = readdirSync(dir).filter((n) => n.endsWith('.js'));
  const named = routes.filter((n) => /too-large/.test(readFileSync(new URL(n, dir), 'utf8')));
  assert.ok(named.length >= 3, `${named.join(', ')}`);
  for (const n of named) {
    const text = readFileSync(new URL(n, dir), 'utf8');
    assert.ok(!/\/\s*1048576|\/\s*\(?1024\s*\*\s*1024/.test(text), `${n} works out a megabyte figure of its own`);
    assert.ok(/limitMb\(/.test(text), `${n} names a limit without the figure rule`);
  }
});

test('MAX_UPLOAD_BYTES of 2048: a curated attachment over it is refused with a figure that is not 0 MB', async () => {
  const a = await sitesApp({ env: { MAX_UPLOAD_BYTES: '2048' } });
  try {
    const id = await addSite(a);
    const o = (await a.inject({ method: 'POST', url: `/api/tenants/${id}/overrides`, headers: as(a, 'full'), payload: { question: 'q', answer: 'a' } })).json();
    const m = multipart({}, { name: 'menu.txt', bytes: Buffer.alloc(3000, 0x61) });
    const over = await a.inject({ method: 'POST', url: `/api/tenants/${id}/overrides/${o.id}/attachment`, headers: { ...as(a, 'full'), ...m.headers }, payload: m.payload });
    assert.equal(over.statusCode, 413);
    assert.notEqual(over.json().error, t('api.error.upload.too-large', { mb: 0 }));
  } finally { await a.close(); }
});
