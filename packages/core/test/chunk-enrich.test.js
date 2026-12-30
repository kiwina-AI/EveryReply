import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { cleanMarkdown, chunkText, documentLabel, CHUNK } from '../src/chunk.js';
import { pageWords, keywordTitles, storedTitle, displayTitle, carryTitles, enrichCatalogue } from '../src/enrich.js';
import { withinTime } from './helpers/net.js';

test('markdown cleaning: images out, links to their text, bare addresses out', () => {
  assert.equal(cleanMarkdown('See ![logo](a.png) the [menu](https://www.example.com/m) at https://www.example.com/x now'), 'See the menu at now');
  assert.equal(cleanMarkdown('[a [b]](https://www.example.com/u)'), 'a [b]');
  assert.equal(cleanMarkdown('a\n\n\n\nb   c'), 'a\n\nb c');
});

test('markdown cleaning is linear on many open brackets and nested links', () => {
  withinTime(() => cleanMarkdown('['.repeat(200000)), 1000, 'open brackets');
  withinTime(() => cleanMarkdown('['.repeat(50) + 'x' + '](y)'.repeat(50)), 100, 'depth 50');
  withinTime(() => cleanMarkdown('[x]('.repeat(100000)), 1000, 'unclosed targets');
});

test('chunks: none for short text, at most 1,500 characters, overlap within 200, long words cut', () => {
  assert.deepEqual(chunkText('short text', 'home'), []);
  const words = Array.from({ length: 2000 }, (_, i) => 'word' + i).join(' ');
  const chunks = chunkText(words, 'page');
  for (const c of chunks) assert.ok(c.text.length <= CHUNK.max && c.text.length > CHUNK.min);
  for (let i = 1; i < chunks.length; i++) {
    const prevTail = chunks[i - 1].text.slice(-CHUNK.overlap);
    const head = chunks[i].text.split(' ')[0];
    assert.ok(prevTail.includes(head), 'overlap carries trailing words');
  }
  const long = chunkText('x'.repeat(5000), 'p');
  assert.ok(long.every((c) => c.text.length <= CHUNK.word));
  assert.equal(long.map((c) => c.text).join(''), 'x'.repeat(5000));
});

test('section headers: the heading a chunk opens under plus headings inside, at most three', () => {
  const text = '# Opening hours\n' + 'We are open every day of the week. '.repeat(10) + '\n## Prices\nBread costs little.\n### Alpha\n### Beta\n### Gamma';
  const [c] = chunkText(text, 'about');
  assert.equal(c.section, 'Opening hours / Prices / Alpha');
  assert.equal(c.header, 'about | Opening hours / Prices / Alpha');
  assert.equal(documentLabel('price_list-2024.pdf'), 'price list 2024');
});

test('property: chunking any text gives bounded chunks drawn from the text', () => {
  fc.assert(fc.property(fc.string({ maxLength: 5000 }), (s) => {
    const words = new Set(cleanMarkdown(s).split(/\s+/));
    for (const c of chunkText(s, 'p')) {
      assert.ok(c.text.length <= CHUNK.max && c.text.length > CHUNK.min);
      for (const w of c.text.split(' ')) assert.ok(words.has(w) || [...words].some((x) => x.includes(w)), w);
    }
  }), { numRuns: 200 });
});

test('page words: lowercased, 3 to 24 characters, not all digits; Turkish and German letters kept whole', () => {
  const w = pageWords('Hello HELLO a 12345 abc-def İstanbul Straße ' + 'x'.repeat(25));
  assert.deepEqual([...w.entries()], [['hello', 2], ['abc', 1], ['def', 1], ['i̇stanbul', 1], ['straße', 1]]);
});

test('keywords: distinctive words, shared words, separator, empty first segment without a title', () => {
  const page = (url, title, text) => ({ url, title, words: pageWords(text) });
  const pages = [
    page('a', 'Bakery', 'bread bread bread rolls common common shop'),
    page('b', '', 'cakes cakes cream common common shop'),
    page('c', 'Contact', 'phone email common shop address'),
    page('d', 'Hours', 'monday friday common shop'),
  ];
  const titles = keywordTitles(pages);
  assert.ok(titles.get('a').startsWith('Bakery · bread'));
  assert.ok(titles.get('b').startsWith(' · cakes'));
  assert.equal(displayTitle(titles.get('b')), '');
  assert.equal(displayTitle(titles.get('a')), 'Bakery');
  assert.ok(!titles.get('a').includes('common'), 'a word on every page is neither distinctive nor shared above 0.95');
  assert.equal(storedTitle('T', [], []), 'T');
  assert.equal(storedTitle('', [], []), '');
  assert.equal(Array.from(storedTitle('t'.repeat(400), ['a'], [])).length, 300);
});

test('re-reads carry known titles forward', () => {
  const out = carryTitles([{ url: 'a', title: '' }, { url: 'b', title: 'new' }], [{ url: 'a', title: 'old' }, { url: 'b', title: 'old' }]);
  assert.deepEqual(out.map((e) => e.title), ['old', 'new']);
});

test('enrichment: ignored pages never read, six at a time, failures keep their titles, 0 disables', async () => {
  const entries = Array.from({ length: 20 }, (_, i) => ({ url: `https://www.example.com/p${i}`, slug: 'p' + i, title: i === 3 ? 'kept' : '' }));
  let inFlight = 0;
  let peak = 0;
  const read = [];
  const readPage = async (url) => {
    read.push(url);
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
    if (url.endsWith('/p3')) throw new Error('down');
    return { model: { title: 'T ' + url.slice(-2), text: 'unique' + url.slice(-2) + ' words here' } };
  };
  const r = await enrichCatalogue(entries, { readPage, max: 10, excludes: ['/p0'] });
  assert.ok(!read.includes('https://www.example.com/p0'));
  assert.equal(read.length, 10);
  assert.ok(peak <= 6);
  assert.equal(r.entries[3].title, 'kept');
  assert.equal(r.read, 9);
  const none = await enrichCatalogue(entries, { readPage, max: 0 });
  assert.equal(none.read, 0);
});

test('property: a chunk of a text with long words of two-unit characters stays within the bound', () => {
  fc.assert(fc.property(fc.integer({ min: 700, max: 3000 }), fc.integer({ min: 0, max: 3 }), (n, pad) => {
    const text = 'a'.repeat(pad) + '\u{1F35E}'.repeat(n) + ' bread and cakes '.repeat(5);
    for (const c of chunkText(text)) {
      const body = typeof c === 'string' ? c : c.text;
      assert.ok(body.length <= CHUNK.max, `a chunk of ${body.length} units`);
      assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(body), 'half a character');
    }
  }), { numRuns: 40 });
});

test('property: a page title holding the separator is shown whole, enriched or not', async () => {
  const fc = (await import('fast-check')).default;
  const { storedTitle: stored, displayTitle: shown, SEPARATOR: SEP } = await import('../src/enrich.js');
  const piece = fc.string({ maxLength: 12 }).map((x) => x.replace(/ /g, ''));
  const title = fc.array(piece, { minLength: 1, maxLength: 4 }).map((p) => p.join(SEP));
  const words = fc.array(fc.stringMatching(/^[a-z]{1,8}$/), { maxLength: 3 });
  fc.assert(fc.property(title, words, words, (t, d, s) => {
    const out = shown(stored(t, d, s)).replace(/ /g, ' ');
    assert.equal(out, t.replace(/ /g, ' ').trim());
  }), { numRuns: 500 });
  assert.equal(shown(stored('Menu · Example Shop', ['sourdough'], ['bread'])).replace(/ /g, ' '), 'Menu · Example Shop');
});
