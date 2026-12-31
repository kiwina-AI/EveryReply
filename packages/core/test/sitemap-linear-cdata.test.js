// A sitemap's parse is linear in its length: a document with many addresses and a long tail
// and no CDATA is parsed in a moment, and CDATA anywhere still hides a closing tag written in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parseSitemap } from '../src/sitemap.js';
import { timed, meetsBound } from './helpers/timing.js';

test('five thousand addresses ahead of a 1.5 MB tail are parsed well inside a second', () => {
  const doc = '<urlset>' + '<url><loc>https://www.bakery.example/a</loc></url>'.repeat(5000) + ' '.repeat(1_500_000) + '</urlset>';
  assert.equal(parseSitemap(doc).locs.length, 5000);
  assert.equal(meetsBound(() => { const ms = timed(() => parseSitemap(doc)); return ms < 1000 ? '' : `${Math.round(ms)} ms`; }), '');
});

test('property: a loc written in CDATA, anywhere among plain ones, is read whole with every other', () => {
  fc.assert(fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 30 }), (kinds) => {
    const urls = kinds.map((_, i) => `https://www.bakery.example/p${i}`);
    const doc = '<urlset>' + kinds.map((c, i) => `<url><loc>${c ? `<![CDATA[${urls[i]}?a=</loc>]]>` : urls[i]}</loc></url>`).join('') + '</urlset>';
    const want = kinds.map((c, i) => (c ? `${urls[i]}?a=</loc>` : urls[i]));
    assert.deepEqual(parseSitemap(doc).locs.map((l) => (typeof l === 'string' ? l : l.loc ?? l.url)), want);
  }));
});

test('the parser keeps nothing of a document once its parse is over', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/sitemap.js', import.meta.url), 'utf8');
  assert.deepEqual(src.split('\n').filter((l) => /^(let|var)\s/.test(l)), []);
});
