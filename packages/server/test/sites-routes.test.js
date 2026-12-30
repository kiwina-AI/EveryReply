// Adding, listing, re-reading and deleting a site; ignore rules, page limit and
// the pages listing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sitesApp, as, addSite, page, sitemap, shopWeb } from './helpers/sites-app.js';
import { t, tn } from '../../core/src/strings.js';

test('adding a site normalises the address, learns the catalogue and returns the embed', async () => {
  const a = await sitesApp({ env: { PUBLIC_URL: 'https://er.example.com' } });
  try {
    const r = await a.inject({ method: 'POST', url: '/api/tenants', headers: as(a, 'session'), payload: { site_url: '  user:secret@shop.example.com  ', name: '  ' } });
    assert.equal(r.statusCode, 200, r.body);
    const b = r.json();
    assert.equal(b.site_url, 'https://shop.example.com/');
    assert.equal(b.name, 'shop.example.com');
    assert.equal(b.pages_indexed, 5);
    assert.equal(b.readable, true);
    assert.equal(b.warning, null);
    assert.equal(b.code, null);
    assert.ok(Number.isInteger(b.elapsed_ms));
    assert.equal(b.embed, `<script src="https://er.example.com/widget.js?tenant=${b.id}" async></script>`);
    const site = await a.store.getTenant(b.id);
    assert.ok(site.site_index.every((e) => e.title), 'inline enrichment gave titles');
    assert.equal(JSON.stringify(site).includes('secret'), false, 'credentials never stored');
    const kinds = JSON.parse((await a.store.getSettings()).site_address_kinds);
    assert.equal(kinds['shop.example.com'], 'public');
  } finally { await a.close(); }
});

test('without a Server Address the embed uses the request origin with its port', async () => {
  const a = await sitesApp();
  try {
    const r = await a.inject({ method: 'POST', url: '/api/tenants', headers: { ...as(a, 'session'), host: 'localhost:8123' }, payload: { site_url: 'shop.example.com' } });
    assert.match(r.json().embed, /src="http:\/\/localhost:8123\/widget\.js\?tenant=/);
  } finally { await a.close(); }
});

test('two concurrent additions create exactly one site; the loser gets 409', async () => {
  const a = await sitesApp();
  try {
    const go = () => a.inject({ method: 'POST', url: '/api/tenants', headers: as(a, 'session'), payload: { site_url: 'shop.example.com' } });
    const rs = await Promise.all([go(), go(), go()]);
    assert.deepEqual(rs.map((r) => r.statusCode).sort(), [200, 409, 409]);
    for (const r of rs.filter((x) => x.statusCode === 409)) assert.deepEqual(r.json(), { error: t('api.error.tenants.site-exists'), code: 'site_exists' });
    assert.equal((await a.store.listTenants()).length, 1);
  } finally { await a.close(); }
});

test('adding refuses a blank address and reports an unreadable site with 422, storing nothing', async () => {
  const a = await sitesApp({ web: {} , resolve: async () => { throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' }); } });
  try {
    const blank = await a.inject({ method: 'POST', url: '/api/tenants', headers: as(a, 'session'), payload: { site_url: '   ' } });
    assert.deepEqual(blank.json(), { error: t('api.error.tenants.site-url-required') });
    const r = await a.inject({ method: 'POST', url: '/api/tenants', headers: as(a, 'session'), payload: { site_url: 'nowhere.example.com' } });
    assert.equal(r.statusCode, 422);
    assert.deepEqual(r.json(), { error: t('api.fetch-failure.dns', { host: 'nowhere.example.com' }), blocked: false });
    assert.equal((await a.store.listTenants()).length, 0);
  } finally { await a.close(); }
});

test('bot protection is reported with blocked true', async () => {
  const web = { 'https://shop.example.com/': { status: 403, headers: { 'cf-mitigated': 'challenge' } } };
  const a = await sitesApp({ web });
  try {
    const r = await a.inject({ method: 'POST', url: '/api/tenants', headers: as(a, 'session'), payload: { site_url: 'shop.example.com' } });
    assert.equal(r.statusCode, 422);
    assert.equal(r.json().blocked, true);
  } finally { await a.close(); }
});

test('a thin catalogue is warned about; an unreadable one outranks it', async () => {
  const thinWeb = { 'https://shop.example.com/': { body: page('Only page') } };
  const a = await sitesApp({ web: thinWeb });
  try {
    const r = (await a.inject({ method: 'POST', url: '/api/tenants', headers: as(a, 'session'), payload: { site_url: 'shop.example.com' } })).json();
    assert.equal(r.pages_indexed, 1);
    assert.equal(r.warning, tn('api.tenants.thin-index', 1));
  } finally { await a.close(); }
  const refused = { 'https://shop.example.com/sitemap.xml': { body: sitemap(['https://shop.example.com/a', 'https://shop.example.com/b']) }, 'https://shop.example.com/a': { status: 403 }, 'https://shop.example.com/b': { status: 403 } };
  const b = await sitesApp({ web: refused });
  try {
    const r = (await b.inject({ method: 'POST', url: '/api/tenants', headers: as(b, 'session'), payload: { site_url: 'shop.example.com' } })).json();
    assert.equal(r.readable, false);
    assert.equal(r.code, 'site_unreachable');
    assert.ok(r.warning.startsWith(t('api.fetch-failure.refused', { host: 'shop.example.com', status: 403 })));
    assert.equal((await b.store.listTenants()).length, 1, 'an unreadable site is still created');
  } finally { await b.close(); }
});

test('a large catalogue is answered at once and titled in the background', async () => {
  const a = await sitesApp({ web: shopWeb(8), env: { ENRICH_INLINE_MAX: '3' } });
  try {
    const r = (await a.inject({ method: 'POST', url: '/api/tenants', headers: as(a, 'session'), payload: { site_url: 'shop.example.com' } })).json();
    assert.equal(r.pages_indexed, 9);
    await a.idle();
    const site = await a.store.getTenant(r.id);
    assert.ok(site.site_index.every((e) => e.title), 'background titles stored');
  } finally { await a.close(); }
});

test('the site list carries exactly the specified fields and never the picture', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const list = (await a.inject({ method: 'GET', url: '/api/tenants', headers: as(a, 'read') })).json().tenants;
    assert.equal(list.length, 1);
    assert.deepEqual(Object.keys(list[0]).sort(), ['accent_color', 'bot_title', 'bubble_icon', 'bubble_image', 'conversations', 'created_at', 'docs', 'enabled', 'excludes', 'greeting', 'hours', 'id', 'indexed_at', 'name', 'overrides', 'pages', 'retention_days', 'search_limit', 'site_links', 'site_url', 'widget_position'].sort());
    assert.equal(list[0].id, id);
    assert.equal(list[0].bubble_image, false);
  } finally { await a.close(); }
});

test('a re-read carries known titles and keeps titles stored meanwhile', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    a.web['https://shop.example.com/page-1'] = { status: 500 };
    const r = await a.inject({ method: 'POST', url: `/api/tenants/${id}/reindex`, headers: as(a, 'full') });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.json(), { pages_indexed: 5, warning: null });
    const site = await a.store.getTenant(id);
    assert.ok(site.site_index.find((e) => e.url.endsWith('page-1')).title, 'old title carried over');
  } finally { await a.close(); }
});

test('saving ignore rules reports non-ignored pages, ignored pages and unused rules', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const r = await a.inject({ method: 'POST', url: `/api/tenants/${id}/excludes`, headers: as(a, 'full'), payload: { excludes: '/page-1\n\n  /old-page  ' } });
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(r.json(), { excludes: ['/page-1', '/old-page'], pages_indexed: 4, pages_ignored: 1, unused_rules: ['/old-page'] });
    const broad = await a.inject({ method: 'POST', url: `/api/tenants/${id}/excludes`, headers: as(a, 'full'), payload: { excludes: ['/*'] } });
    assert.deepEqual(broad.json(), { error: t('api.error.excludes.too-broad', { rule: '/*' }) });
  } finally { await a.close(); }
});

test('a page found by rendering survives the ignore rules being saved, and not a re-read', async () => {
  const a = await sitesApp();
  try {
    a.ctx.renderer = { render: async () => page('Home', ['https://shop.example.com/rendered-only']) };
    a.web['https://shop.example.com/rendered-only'] = { body: page('Rendered only') };
    const id = await addSite(a);
    const has = async () => (await a.store.getTenant(id)).site_index.some((e) => e.url === 'https://shop.example.com/rendered-only');
    assert.equal(await has(), true, 'render appended the page');
    a.ctx.renderer = null;
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/excludes`, headers: as(a, 'full'), payload: { excludes: ['/page-2'] } });
    assert.equal(await has(), true, 'kept by an ignore-rule save');
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/reindex`, headers: as(a, 'full') });
    await a.idle();
    assert.equal(await has(), false, 'dropped by the next full re-read');
  } finally { await a.close(); }
});

test('the pages listing counts only non-ignored pages against the limit', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/excludes`, headers: as(a, 'full'), payload: { excludes: ['/page-1'] } });
    const lim = await a.inject({ method: 'POST', url: `/api/tenants/${id}/page-limit`, headers: as(a, 'full'), payload: { limit: '2.9' } });
    assert.deepEqual(lim.json(), { limit: 2, is_default: false });
    const p = (await a.inject({ method: 'GET', url: `/api/tenants/${id}/pages`, headers: as(a, 'read') })).json();
    assert.equal(p.available, 5);
    assert.equal(p.ignored, 1);
    assert.equal(p.searchable, 2);
    assert.equal(p.beyond, 2);
    assert.equal(p.max_useful_limit, 4);
    assert.equal(p.limit, 2);
    assert.equal(p.untitled, 0);
    const ig = p.pages.find((x) => x.ignored_by);
    assert.equal(ig.ignored_by, '/page-1');
    assert.equal('beyond_limit' in ig, false);
    assert.equal(p.pages.filter((x) => x.beyond_limit).length, 2);
    const def = await a.inject({ method: 'POST', url: `/api/tenants/${id}/page-limit`, headers: as(a, 'full'), payload: { limit: 'default' } });
    assert.deepEqual(def.json(), { limit: 400, is_default: true });
    const high = await a.inject({ method: 'POST', url: `/api/tenants/${id}/page-limit`, headers: as(a, 'full'), payload: { limit: 5001 } });
    assert.deepEqual(high.json(), { error: t('api.error.page-limit.too-high', { max: 5000 }) });
    const zero = await a.inject({ method: 'POST', url: `/api/tenants/${id}/page-limit`, headers: as(a, 'full'), payload: { limit: 0 } });
    assert.deepEqual(zero.json(), { error: t('api.error.page-limit.not-whole') });
  } finally { await a.close(); }
});

test('the pages listing shows only the page title, never keywords', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const stored = (await a.store.getTenant(id)).site_index;
    assert.ok(stored.some((e) => e.title.includes(' · ')), 'stored titles carry keywords');
    const p = (await a.inject({ method: 'GET', url: `/api/tenants/${id}/pages`, headers: as(a, 'read') })).json();
    assert.ok(p.pages.every((x) => !x.title.includes(' · ')));
  } finally { await a.close(); }
});

test('an ignored page is never fetched when the site is re-read and titled', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    a.transport.calls.length = 0;
    const r = await a.inject({ method: 'POST', url: `/api/tenants/${id}/excludes`, headers: as(a, 'full'), payload: { excludes: ['/page-2'] } });
    assert.equal(r.statusCode, 200);
    await a.idle();
    assert.ok(a.transport.calls.some((u) => u.endsWith('/page-1')), 'other pages were read');
    assert.equal(a.transport.calls.some((u) => u.endsWith('/page-2')), false);
  } finally { await a.close(); }
});

test('adding: only a missing or empty address is blank; a value of another type is an invalid address', async () => {
  const a = await sitesApp({ web: {} });
  try {
    for (const site_url of [42, {}, [], true, ['https://www.bakery.example/']]) {
      const r = await a.inject({ method: 'POST', url: '/api/tenants', headers: as(a, 'session'), payload: { site_url } });
      assert.equal(r.statusCode, 400, JSON.stringify(site_url));
      assert.deepEqual(r.json(), { error: t('api.error.tenants.invalid-url') }, JSON.stringify(site_url));
    }
    for (const payload of [{}, { site_url: null }, { site_url: '' }]) {
      const r = await a.inject({ method: 'POST', url: '/api/tenants', headers: as(a, 'session'), payload });
      assert.deepEqual(r.json(), { error: t('api.error.tenants.site-url-required') }, JSON.stringify(payload));
    }
    assert.equal((await a.store.listTenants()).length, 0);
  } finally { await a.close(); }
});
