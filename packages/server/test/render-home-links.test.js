// The action links kept for a site are the ones its rendered home page shows now.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sitesApp, addSite } from './helpers/sites-app.js';

test('a render that no longer shows an action link removes it; an unchanged render writes nothing', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    let html = '<html><body><h1>Bakery</h1><p>Fresh bread.</p><a href="https://wa.me/442079460123">WhatsApp us</a> <a href="https://maps.google.com/maps?q=bakery">Find us</a></body></html>';
    a.ctx.renderer = { render: async () => html };
    await a.ctx.sites.learner.renderHome(id);
    const first = (await a.store.getTenant(id)).site_links;
    assert.ok(first.length > 0, 'the render showed no action link');
    let writes = 0;
    const update = a.store.updateTenant.bind(a.store);
    a.store.updateTenant = async (...x) => { writes += 1; return update(...x); };
    await a.ctx.sites.learner.renderHome(id);
    assert.equal(writes, 0, 'the same links are not written again');
    html = '<html><body><h1>Bakery</h1><p>Fresh bread.</p></body></html>';
    await a.ctx.sites.learner.renderHome(id);
    assert.deepEqual((await a.store.getTenant(id)).site_links, []);
  } finally { await a.close(); }
});

test('an ignore rule saved while the home page renders covers the pages that render revealed', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const site = await a.store.getTenant(id);
    const page = new URL('/hidden-offer', site.site_url).href;
    a.ctx.renderer = { render: async () => {
      await a.store.updateTenant(id, { excludes: ['/hidden-offer'] });
      return `<html><body><h1>Shop</h1><a href="${page}">Offer</a></body></html>`;
    } };
    await a.ctx.sites.learner.renderHome(id);
    const urls = ((await a.store.getTenant(id)).site_index ?? []).map((e) => e.url);
    assert.equal(urls.includes(page), false, urls.join(' '));
  } finally { await a.close(); }
});

test('action links stored with their fields in another order are the same links, and are not written again', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    a.ctx.renderer = { render: async () => '<html><body><h1>Bakery</h1><a href="https://wa.me/442079460123">WhatsApp us</a></body></html>' };
    await a.ctx.sites.learner.renderHome(id);
    const links = (await a.store.getTenant(id)).site_links;
    assert.ok(links.length > 0, 'no action link');
    await a.store.updateTenant(id, { site_links: links.map((l) => ({ url: l.url, text: l.text })) });
    let writes = 0;
    const update = a.store.updateTenant.bind(a.store);
    a.store.updateTenant = async (...x) => { writes += 1; return update(...x); };
    await a.ctx.sites.learner.renderHome(id);
    assert.equal(writes, 0);
  } finally { await a.close(); }
});

test('the relative links of a rendered home page are read at the address the home page redirects to', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const site = await a.store.getTenant(id);
    const landed = new URL('/en/', site.site_url).href;
    a.web[site.site_url] = { status: 301, headers: { location: '/en/' } };
    a.web[landed] = { body: '<html><body><h1>Shop</h1><p>Welcome.</p></body></html>' };
    let rendered = null;
    a.ctx.renderer = { render: async (url) => { rendered = url; return '<html><body><h1>Shop</h1><a href="seasonal-offer">Offer</a></body></html>'; } };
    await a.ctx.sites.learner.renderHome(id);
    assert.equal(rendered, landed);
    const urls = ((await a.store.getTenant(id)).site_index ?? []).map((e) => e.url);
    assert.ok(urls.includes(new URL('/en/seasonal-offer', site.site_url).href), urls.join(' '));
    assert.equal(urls.includes(new URL('/seasonal-offer', site.site_url).href), false, urls.join(' '));
  } finally { await a.close(); }
});
