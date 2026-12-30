// The sitemap reader reads the document's structure, never a flat scan of it: a
// <loc> is a page only directly inside <url> or <sitemap>, whatever an extension
// wraps around its own, and a CDATA section is the value's text, markup included.
// The property generates the documents (extension elements, nesting and values);
// the one worked example is a bakery's sitemap.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parseSitemap } from '../src/sitemap.js';

const SITE = 'https://www.bakery.example';
const xmlEscape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** An extension element, as the picture, video and news schemas write one. */
const extension = fc.record({
  prefix: fc.constantFrom('image', 'video', 'news', 'xhtml', 'mobile'),
  inner: fc.constantFrom('loc', 'content_loc', 'player_loc', 'link'),
  address: fc.constantFrom(`${SITE}/team.jpg`, `${SITE}/film.mp4`, `${SITE}/en/menu`),
});

test('a page is a loc inside url or sitemap, and nothing an extension element holds', () => {
  fc.assert(fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 400 }), fc.array(extension, { maxLength: 3 })), { minLength: 1, maxLength: 12 }),
    fc.boolean(), (entries, isIndex) => {
      const tag = isIndex ? 'sitemapindex' : 'urlset';
      const entry = isIndex ? 'sitemap' : 'url';
      const pages = entries.map(([n]) => `${SITE}/page${n}`);
      const body = entries.map(([n, exts]) => {
        const extras = exts.map((e) => `<${e.prefix}:${e.prefix}><${e.prefix}:${e.inner}>${xmlEscape(e.address)}</${e.prefix}:${e.inner}></${e.prefix}:${e.prefix}>`).join('');
        return `<${entry}><loc>${xmlEscape(`${SITE}/page${n}`)}</loc><lastmod>2026-12-05</lastmod>${extras}</${entry}>`;
      }).join('');
      const r = parseSitemap(`<?xml version="1.0"?><${tag}>${body}</${tag}>`);
      assert.deepEqual(r.locs, pages);
      assert.equal(r.isIndex, isIndex);
    }), { numRuns: 400 });
});

test('a CDATA section is the value, with any markup inside it kept as text', () => {
  fc.assert(fc.property(fc.constantFrom('</loc>', '</url>', '<loc>', ']]', '<![CDATA[', '<!-- -->', '</loc >'), fc.boolean(), (markup, wrapped) => {
    const value = `${SITE}/a?q=${markup}`;
    const written = wrapped ? `<![CDATA[${value}]]>` : xmlEscape(value);
    const r = parseSitemap(`<urlset><url><loc>${written}</loc></url></urlset>`);
    assert.deepEqual(r.locs, [value], written);
  }), { numRuns: 200 });
});

test("the bakery's sitemap: the menu page is read, the team photograph and the film are not", () => {
  const r = parseSitemap('<urlset><url><loc><![CDATA[https://www.bakery.example/menu?q=</loc>]]></loc>'
    + '<image:image><image:loc>https://www.bakery.example/team.jpg</image:loc></image:image>'
    + '<video:video><video:content_loc>https://www.bakery.example/film.mp4</video:content_loc></video:video></url></urlset>');
  assert.deepEqual(r.locs, ['https://www.bakery.example/menu?q=</loc>']);
});

test('a self-closing element and an unclosed extension leave the pages that follow readable', () => {
  const r = parseSitemap('<urlset><url><loc/><loc>https://www.bakery.example/a</loc></url>'
    + '<url><image:image><image:loc>https://www.bakery.example/p.jpg</image:loc><loc>https://www.bakery.example/not-a-page</loc></image:image>'
    + '<loc>https://www.bakery.example/b</loc></url></urlset>');
  assert.deepEqual(r.locs, ['https://www.bakery.example/a', 'https://www.bakery.example/b']);
});
