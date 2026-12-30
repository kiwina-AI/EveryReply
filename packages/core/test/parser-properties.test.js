import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parseSitemap, decodeXmlEntities } from '../src/sitemap.js';
import { pageModel } from '../src/page-model.js';
import { cleanMarkdown } from '../src/chunk.js';
import { slugOf } from '../src/scope.js';
import { limitNesting, MAX_DEPTH } from '../src/html-depth.js';
import { pageWords } from '../src/enrich.js';

const xmlEscape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

test('property: every loc written into a sitemap is read back exactly', () => {
  fc.assert(fc.property(fc.array(fc.webUrl({ withQueryParameters: true }), { maxLength: 20 }), fc.boolean(), (urls, isIndex) => {
    const tag = isIndex ? 'sitemapindex' : 'urlset';
    const entry = isIndex ? 'sitemap' : 'url';
    const xml = `<${tag}>${urls.map((u) => `<${entry}><loc> ${xmlEscape(u)} </loc><image:image><image:loc>https://img.example/p.jpg</image:loc></image:image></${entry}>`).join('')}</${tag}>`;
    const r = parseSitemap(xml);
    assert.deepEqual(r.locs, urls.filter((u) => u.trim() !== ''));
    assert.equal(r.isIndex, isIndex);
  }));
});

test('property: entity decoding inverts escaping and never throws', () => {
  fc.assert(fc.property(fc.string(), (s) => {
    assert.equal(decodeXmlEntities(xmlEscape(s)), s);
    decodeXmlEntities('&' + s + ';');
  }));
});

test('property: the page model of any text is well-formed and its links are http or https', () => {
  fc.assert(fc.property(fc.string({ maxLength: 500 }), (s) => {
    const m = pageModel(s, 'https://www.example.com/');
    assert.equal(typeof m.text, 'string');
    for (const h of m.hrefs) assert.match(h, /^https?:\/\//);
    for (const l of m.actionLinks) { assert.match(l.url, /^https?:\/\//); assert.ok(l.label.length > 0 && Array.from(l.label).length <= 80); }
    assert.ok(!/\n{3,}/.test(m.text));
  }), { numRuns: 300 });
});

test('property: text survives the nesting limit; depth beyond the limit is cut', () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 3000 }), (n) => {
    const html = '<div>'.repeat(n) + 'kept words' + '</div>'.repeat(n);
    const out = limitNesting(html);
    assert.ok(out.includes('kept words'));
    assert.ok((out.match(/<div>/g) ?? []).length <= Math.max(MAX_DEPTH, Math.min(n, MAX_DEPTH)));
  }), { numRuns: 50 });
});

test('property: markdown cleaning never lengthens text beyond its input', () => {
  fc.assert(fc.property(fc.string({ unit: fc.constantFrom('[', ']', '(', ')', '!', 'a', ' ', '\n', 'h'), maxLength: 300 }), (s) => {
    assert.ok(cleanMarkdown(s).length <= s.length);
  }), { numRuns: 1000 });
});

test('property: slugs are never empty and at most 120 characters', () => {
  fc.assert(fc.property(fc.webUrl(), (u) => {
    const s = slugOf(u);
    assert.ok(s.length > 0 && Array.from(s).length <= 120);
  }));
});

test('property: page words are 3 to 24 characters and never all digits', () => {
  fc.assert(fc.property(fc.string({ maxLength: 300 }), (s) => {
    for (const w of pageWords(s).keys()) {
      const n = Array.from(w).length;
      assert.ok(n >= 3 && n <= 24 && !/^\p{N}+$/u.test(w));
    }
  }));
});

test('a closing tag inside a CDATA section is text of the address, and a picture is never a page', () => {
  const r = parseSitemap('<urlset><url><loc><![CDATA[https://www.bakery.example/a?q=</loc>]]></loc>'
    + '<image:image><image:loc>https://www.bakery.example/team.jpg</image:loc></image:image>'
    + '<video:video><video:content_loc>https://www.bakery.example/v.mp4</video:content_loc></video:video></url></urlset>');
  assert.deepEqual(r.locs, ['https://www.bakery.example/a?q=</loc>']);
});
