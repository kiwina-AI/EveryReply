// An address an ignore rule covers is never added to a site's catalogue by a
// path that discovers pages, and its page is never read. The writers of the
// stored catalogue are found by searching the source, so a path added later
// joins the subjects on its own, and every form a rule can take is driven.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sitesApp, as, addSite, page, sitemap } from './helpers/sites-app.js';
import { sourceFiles, hits } from './helpers/source.js';
import { isExcluded } from '../../core/src/excludes.js';

const SITE = 'https://shop.example.com/';
const IGNORED = 'https://shop.example.com/rendered-only';

// Every writer of a site's stored catalogue, with how each one meets the rule.
// A full read's catalogue is stored whole on purpose, so a rule saved later
// needs no re-read; the rules apply to every title read, answer and count, which
// the case on the stored-whole catalogue below holds to its word.
const WRITERS = {
  layOnto: 'the catalogue of a full read, stored whole on purpose: an ignore rule saved later needs no re-read',
  mergeTitles: 'titles for pages already stored: it adds no address',
  appendRendered: 'the pages the home-page render reveals, which this case drives over every form of a rule',
};

test('every writer of a stored catalogue is one this case places', () => {
  const files = sourceFiles();
  assert.ok(/store\.setSiteIndex\(/.test('await store.setSiteIndex(id, entries)'), 'the search cannot see its own specimen');
  const writers = hits(files, /store\.setSiteIndex\(/, (f) => /\/(store|worker)\//.test(f.path) || f.path.includes('store-conformance'));
  assert.ok(writers.length >= 3, `writers found: ${writers.join(' | ')}`);
  for (const line of writers) {
    const named = Object.keys(WRITERS).some((name) => line.includes(name));
    assert.ok(named, `${line} writes a catalogue by a path this case does not place`);
  }
});

/** A site whose home page, when rendered, reveals one more address. */
function web() {
  const urls = ['https://shop.example.com/page-1', 'https://shop.example.com/page-2'];
  return {
    'https://shop.example.com/sitemap.xml': { body: sitemap(urls) },
    [SITE]: { body: page('Example Shop home') },
    [urls[0]]: { body: page('Page 1 of the shop') },
    [urls[1]]: { body: page('Page 2 of the shop') },
    [IGNORED]: { body: page('Rendered only') },
  };
}

const RULES = ['/rendered-only', '/rendered-only/', '/rendered-only?a=1', 'rendered-only', '/rendered*', 'https://shop.example.com/rendered-only', '/RENDERED-ONLY', '/rendered%2donly'];

test('every form of an ignore rule keeps a page found by rendering out of the catalogue', async () => {
  let covered = 0;
  for (const rule of RULES) {
    if (!isExcluded(IGNORED, [rule])) continue; // a form this rule language does not cover
    covered += 1;
    const a = await sitesApp({ web: web() });
    try {
      const id = await addSite(a);
      const saved = await a.inject({ method: 'POST', url: `/api/tenants/${id}/excludes`, headers: as(a, 'full'), payload: { excludes: [rule] } });
      assert.equal(saved.statusCode, 200, saved.body);
      a.ctx.renderer = { render: async () => page('Home', [IGNORED]) };
      const reread = await a.inject({ method: 'POST', url: `/api/tenants/${id}/reindex`, headers: as(a, 'full') });
      assert.equal(reread.statusCode, 200, reread.body);
      await a.idle();
      const stored = (await a.store.getTenant(id)).site_index;
      const kept = stored.filter((e) => isExcluded(e.url, [rule])).map((e) => e.url);
      assert.deepEqual(kept, [], `the rule ${rule} left ${kept.join(', ')} in the catalogue`);
      assert.equal(a.transport.calls.includes(IGNORED), false, `the rule ${rule} did not stop the page being read`);
    } finally { await a.close(); }
  }
  assert.ok(covered >= 5, `${covered} forms of the rule were driven`);
});

test('a page the render reveals is added when no rule covers it', async () => {
  const a = await sitesApp({ web: web() });
  try {
    a.ctx.renderer = { render: async () => page('Home', [IGNORED]) };
    const id = await addSite(a);
    await a.idle();
    const stored = (await a.store.getTenant(id)).site_index;
    assert.ok(stored.some((e) => e.url === IGNORED), `the render added nothing: ${stored.map((e) => e.url).join(', ')}`);
  } finally { await a.close(); }
});

test('the catalogue a full read builds is stored whole, and an ignored page of it is counted as ignored', async () => {
  const a = await sitesApp({ web: web() });
  try {
    const id = await addSite(a);
    const saved = await a.inject({ method: 'POST', url: `/api/tenants/${id}/excludes`, headers: as(a, 'full'), payload: { excludes: ['/page-2'] } });
    assert.equal(saved.statusCode, 200, saved.body);
    assert.equal(saved.json().pages_ignored, 1);
    const stored = (await a.store.getTenant(id)).site_index;
    assert.ok(stored.some((e) => e.url === 'https://shop.example.com/page-2'), 'the stored catalogue dropped a page on a rule being saved');
    const pages = (await a.inject({ method: 'GET', url: `/api/tenants/${id}/pages`, headers: as(a, 'read') })).json();
    assert.equal(pages.ignored, 1);
    assert.equal(pages.pages.some((r) => r.url === 'https://shop.example.com/page-2' && r.ignored_by === null), false, 'an ignored page is listed as searchable');
    assert.equal(pages.pages.find((r) => r.url === 'https://shop.example.com/page-2').ignored_by, '/page-2');
  } finally { await a.close(); }
});
