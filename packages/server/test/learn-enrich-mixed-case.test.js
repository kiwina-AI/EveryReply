// A site is enriching under its id however the id is written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sitesApp, addSite } from './helpers/sites-app.js';

test('an enrichment started under a mixed-case id is seen under every writing of the id while it runs', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const learner = a.ctx.sites.learner;
    const get = a.store.getTenant.bind(a.store);
    let seen = null;
    // The catalogue is read once the enrichment has begun: the moment to ask.
    a.store.getTenant = async (x) => {
      const row = await get(String(x).toLowerCase());
      if (!row) return row;
      const index = row.site_index;
      return Object.defineProperty({ ...row }, 'site_index', { get: () => { seen ??= [learner.isEnriching(id), learner.isEnriching(id.toUpperCase())]; return index; } });
    };
    await learner.enrichStored(id.toUpperCase());
    assert.deepEqual(seen, [true, true]);
    assert.deepEqual([learner.isEnriching(id), learner.isEnriching(id.toUpperCase())], [false, false]);
  } finally { await a.close(); }
});

test('property: a site is enriching exactly while more enrichments have begun than ended', async () => {
  const fc = (await import('fast-check')).default;
  const { countedMarks } = await import('../src/sites/learn.js');
  fc.assert(fc.property(fc.array(fc.boolean(), { maxLength: 40 }), (steps) => {
    const m = countedMarks();
    let running = 0;
    for (const begin of steps) {
      if (begin) { m.add('s'); running++; } else if (running > 0) { m.delete('s'); running--; }
      assert.equal(m.has('s'), running > 0);
    }
  }));
});

test('the learner marks enrichments with the counting set', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/sites/learn.js', import.meta.url), 'utf8');
  assert.match(src, /const enriching = countedMarks\(\);/);
});
