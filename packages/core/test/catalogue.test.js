import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { createReader } from '../src/reader.js';
import { buildCatalogue, bindSiteRead, walkSitemaps, WALK } from '../src/catalogue.js';
import { parseSitemap, decodeXmlEntities } from '../src/sitemap.js';
import { scriptedTransport, tableResolver, publicAddress } from './helpers/net.js';
import { hostileTargets, hostileResolverTable } from './helpers/hostile-addresses.js';

const PUB = publicAddress();
const SITE = 'https://www.example.com/';
const urlset = (locs) => `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs.map((l) => `<url><loc>${l}</loc></url>`).join('')}</urlset>`;
const index = (locs) => `<sm:sitemapindex xmlns:sm="x">${locs.map((l) => `<sm:sitemap><sm:loc>${l}</sm:loc></sm:sitemap>`).join('')}</sm:sitemapindex>`;

function site(routes, { robotsMode = 'warn', maxStored = 5000, consent = 'owner', siteUrl = SITE, extra = {} } = {}) {
  const { transport, calls } = scriptedTransport(routes);
  const { resolve } = tableResolver({ 'www.example.com': [PUB], 'example.com': [PUB], 'shop.example.com': [PUB], 'example.example.net': [PUB], ...hostileResolverTable(), ...extra });
  const reader = createReader({ transport, resolve });
  const bound = bindSiteRead(reader, { siteUrl, consent, robotsMode });
  const build = (o = {}) => buildCatalogue({ siteUrl, ...bound, robotsMode, maxStored, ...o });
  return { build, calls, bound };
}

test('sitemap locs are trimmed and entity-decoded; any namespace prefix is read', () => {
  const s = parseSitemap(`﻿<?xml?><!-- c --><urlset><url><loc>\n https://www.example.com/a?x=1&amp;y=2 \n</loc></url><url><loc><![CDATA[https://www.example.com/b&c]]></loc></url></urlset>`);
  assert.deepEqual(s.locs, ['https://www.example.com/a?x=1&y=2', 'https://www.example.com/b&c']);
  assert.equal(s.isIndex, false);
  assert.equal(parseSitemap(index(['https://www.example.com/s.xml'])).isIndex, true);
  assert.equal(decodeXmlEntities('&#x110000;&#65;&#xD800;&zz;'), '&#x110000;A&#xD800;&zz;');
});

test('robots.txt hints, sitemap.xml and sitemap_index.xml seed the queue; index entries with queries are sitemaps', async () => {
  const { build, calls } = site({
    'https://www.example.com/robots.txt': 'User-agent: *\nSitemap: https://www.example.com/hinted.xml\nDisallow: /wp-sitemap-x.xml',
    'https://www.example.com/hinted.xml': index(['https://www.example.com/sitemap.xml?page=2']),
    'https://www.example.com/sitemap.xml?page=2': urlset(['https://www.example.com/p2']),
    'https://www.example.com/wp-sitemap-x.xml': urlset(['https://www.example.com/p3']),
    'https://www.example.com/sitemap.xml': gzipSync(urlset(['https://www.example.com/p1', 'https://www.example.com/child.xml.gz'])),
    'https://www.example.com/child.xml.gz': gzipSync(urlset(['https://www.example.com/p4'])),
  });
  const r = await build();
  assert.deepEqual(r.entries.map((e) => e.url).sort(), ['https://www.example.com/', 'https://www.example.com/p1', 'https://www.example.com/p2', 'https://www.example.com/p3', 'https://www.example.com/p4']);
  assert.equal(r.entries[0].slug, 'home');
  assert.ok(!r.entries.some((e) => e.url.includes('.xml')), 'sitemaps are never catalogued as pages');
  assert.ok(calls.some((c) => c.url === 'https://www.example.com/sitemap_index.xml'));
});

test('scope is applied before any request: sitemap and robots on other hosts are left alone', async () => {
  const { build, calls } = site({
    'https://www.example.com/robots.txt': 'Sitemap: https://example.example.net/s.xml',
    'https://www.example.com/sitemap.xml': index(['https://example.example.net/x.xml', 'https://shop.example.com/s.xml']),
    'https://shop.example.com/s.xml': urlset(['https://shop.example.com/a', 'https://example.example.net/b', 'ftp://www.example.com/c']),
  }, { robotsMode: 'obey' });
  const r = await build();
  assert.ok(!calls.some((c) => c.url.includes('example.example.net')), 'no request to another host');
  assert.ok(r.entries.some((e) => e.url === 'https://shop.example.com/a'));
  assert.ok(!r.entries.some((e) => e.url.includes('example.net') || e.url.startsWith('ftp:')));
});

test('a sitemap or robots.txt pointing at a hostile address never reaches it', async () => {
  for (const target of hostileTargets()) {
    const routes = {
      'https://www.example.com/robots.txt': `Sitemap: ${target.url}x.xml`,
      'https://www.example.com/sitemap.xml': index([`${target.url}s.xml`]),
      'https://www.example.com/': `<a href="${target.url}">x</a>`,
    };
    const { build, calls } = site(routes);
    const r = await build();
    const hostileHost = new URL(target.url).host;
    assert.ok(!calls.some((c) => new URL(c.url).host === hostileHost), target.why);
    if (!hostileHost.endsWith('example.com')) assert.ok(!r.entries.some((e) => new URL(e.url).host === hostileHost), target.why);
  }
});

test('a sitemap child that resolves to a private address is refused although it is in scope', async () => {
  const { build, calls } = site({
    'https://www.example.com/sitemap.xml': index(['https://shop.example.com/s.xml']),
    'https://www.example.com/': 'home',
  }, { extra: { 'shop.example.com': ['10.0.0.9'] } });
  await build();
  assert.ok(!calls.some((c) => c.url.startsWith('https://shop.example.com')));
});

test('walk limits: at most 50 documents, a queue of 50, and the time budget', async () => {
  const many = Array.from({ length: 200 }, (_, i) => `https://www.example.com/s${i}.xml`);
  const routes = (url) => (url.endsWith('/sitemap.xml') ? index(many) : url.includes('/s') ? index(many) : undefined);
  const { calls, bound } = site(routes);
  const w = await walkSitemaps('https://www.example.com', { ...bound, base: 'example.com', maxPages: 10 });
  assert.ok(w.documents <= WALK.maxDocuments);
  assert.ok(calls.filter((c) => c.url.endsWith('.xml')).length <= WALK.maxQueue);
  let t = 0;
  const slow = await walkSitemaps('https://www.example.com', { ...bound, base: 'example.com', maxPages: 10, now: () => (t += 30000) });
  assert.equal(slow.stopped, 'time');
});

test('the catalogue cap is counted and reported, home page included and kept first', async () => {
  const locs = Array.from({ length: 30 }, (_, i) => `https://www.example.com/p${i}`);
  const { build } = site({ 'https://www.example.com/sitemap.xml': urlset(locs) }, { maxStored: 10 });
  const r = await build();
  assert.equal(r.entries.length, 10);
  assert.equal(r.capped, true);
  assert.equal(r.entries[0].url, 'https://www.example.com/');
  assert.ok(r.available >= 11);
  assert.deepEqual(r.truncations[0].what, 'catalogue');
});

test('home page links are used when sitemaps give nothing: any element with href, assets skipped', async () => {
  const { build } = site({
    'https://www.example.com/': '<x-nav href="/about">A</x-nav><a href="/c.css">c</a><a href="/contact#f">C</a><a href="https://other.example.net/">o</a>',
  });
  const r = await build();
  assert.deepEqual(r.entries.map((e) => e.url), ['https://www.example.com/', 'https://www.example.com/about', 'https://www.example.com/contact']);
  assert.equal(r.source, 'links');
});

test('a failing home page read fails the learn', async () => {
  const { build } = site({ 'https://www.example.com/': { status: 503 } });
  await assert.rejects(build(), (e) => e.code === 'HTTP_STATUS' && e.status === 503);
});

test('the www twin and http entries are canonicalised to the site as added', async () => {
  const { build } = site({
    'https://www.example.com/sitemap.xml': urlset(['http://example.com/a', 'https://WWW.example.com/a#x', 'https://example.com/', 'http://www.example.com/b']),
  });
  const r = await build();
  assert.deepEqual(r.entries.map((e) => e.url), ['https://www.example.com/a', 'https://www.example.com/', 'https://www.example.com/b']);
});

test('obey mode: disallowed pages are not listed, the home page only when allowed', async () => {
  const { build } = site({
    'https://www.example.com/robots.txt': 'User-agent: *\nDisallow: /\nAllow: /ok\nAllow: /sitemap\n',
    'https://www.example.com/sitemap.xml': urlset(['https://www.example.com/ok', 'https://www.example.com/no']),
  }, { robotsMode: 'obey' });
  const r = await build();
  assert.deepEqual(r.entries.map((e) => e.url), ['https://www.example.com/ok']);
});

test('ignore rules are applied only when passed; an ignored home page is not added back', async () => {
  const { build } = site({ 'https://www.example.com/sitemap.xml': urlset(['https://www.example.com/a', 'https://www.example.com/admin/x']) });
  assert.equal((await build()).entries.length, 3);
  const r = await build({ excludes: ['/admin', 'https://www.example.com/'] });
  assert.deepEqual(r.entries.map((e) => e.url), ['https://www.example.com/a']);
});

test('a home page at a path keeps the origin as home', async () => {
  const { build } = site({ 'https://www.example.com/sitemap.xml': urlset(['https://www.example.com/x']) }, { siteUrl: 'https://www.example.com/en/' });
  const r = await build();
  assert.equal(r.entries[0].url, 'https://www.example.com/');
});

test('when the typed origin redirects and its home page gives no links, the landed origin sitemaps are read', async () => {
  const { build } = site({
    'https://www.example.com/': { status: 301, headers: { location: 'https://shop.example.com/' } },
    'https://shop.example.com/': '<p>no links</p>',
    'https://shop.example.com/sitemap.xml': urlset(['https://shop.example.com/item']),
  });
  const r = await build();
  assert.ok(r.entries.some((e) => e.url === 'https://shop.example.com/item'));
});

test('robots.txt reads stop at the budget: later origins are treated as unread, and nothing waits past it', async () => {
  const { robotsFilter } = await import('../src/catalogue.js');
  let t = 0;
  const asked = [];
  const robotsFor = async (origin) => { asked.push(origin); t += 1000; return { kind: 'none' }; };
  const urls = Array.from({ length: 100 }, (_, i) => `https://a${i}.example.com/p`);
  const out = await robotsFilter(urls, true, robotsFor, { now: () => t, budgetMs: 5000 });
  assert.ok(asked.length <= 6, `asked ${asked.length}`);
  assert.equal(out.length, asked.length, 'only the origins read before the budget are kept');
});
