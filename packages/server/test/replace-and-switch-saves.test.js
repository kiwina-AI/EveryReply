// A replaced file is counted against its site once, and a save typed for a site reaches that site after another is opened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { uploadRoom } from '../src/sites/upload-room.js';

const roomy = async () => ({ bavail: 1e9, blocks: 1e9, bsize: 4096 });

test('a file replacing another fits whenever the site total after the replacement fits', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 1000 }), fc.integer({ min: 0, max: 1000 }), fc.integer({ min: 0, max: 1000 }), fc.integer({ min: 1, max: 3000 }),
    async (others, old, size, max) => {
      const store = { uploadBytes: async () => others + old };
      const ok = await uploadRoom({ dir: '/tmp', siteId: 's', size, replaces: old, config: { UPLOAD_SITE_MAX_BYTES: max, UPLOAD_DISK_RESERVE_PERCENT: 0 }, store, statfsOf: roomy });
      assert.equal(ok, others + size <= max);
    }));
});

test('the curated attachment route names the file it replaces', () => {
  const text = readFileSync(new URL('../src/routes/overrides.js', import.meta.url), 'utf8');
  assert.match(text, /uploadRoom\(\{[^}]*replaces[^}]*\}\)/);
});

test('an automatic save is sent for the site it was typed for, whatever site is open by then', () => {
  const text = readFileSync(new URL('../ui/console/lib/autosave.js', import.meta.url), 'utf8');
  assert.ok(!/if \(!scope\.live\(\)[^)]*\) return;/.test(text), 'a save is dropped once another site is open');
  assert.match(text, /save\(scope\.lasting\(\), value\)/, 'a save is stopped by opening another site');
  const site = readFileSync(new URL('../ui/console/lib/site.js', import.meta.url), 'utf8');
  const lasting = site.slice(site.indexOf('lasting:'));
  assert.ok(!/signal \}|\.\.\.opts, signal/.test(lasting.slice(0, lasting.indexOf('}),'))), 'the lasting scope still carries the abort signal');
});
