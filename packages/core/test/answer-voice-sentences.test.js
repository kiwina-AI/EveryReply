// The voice check works on whole sentences: a stop inside a figure or an address never ends a
// sentence, and each order to act carries its own link whatever other links the answer holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { checkVoice, sentences } from '../src/answer-voice.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/);
const figure = fc.tuple(fc.integer({ min: 0, max: 999 }), fc.integer({ min: 0, max: 99 })).map(([a, b]) => `${a}.${String(b).padStart(2, '0')}`);
const host = fc.array(word, { minLength: 2, maxLength: 4 }).map((p) => `www.${p.join('.')}`);
const dotted = fc.oneof(figure, host, host.map((h) => `https://${h}/a.b`));

test('a stop inside a figure or an address never ends a sentence', () => {
  fc.assert(fc.property(fc.array(fc.tuple(word, dotted, word), { minLength: 1, maxLength: 5 }), (parts) => {
    const text = parts.map(([a, d, b]) => `${a} ${d} ${b}.`).join(' ');
    const got = sentences(text);
    assert.equal(got.join(''), text);
    assert.equal(got.length, parts.length);
    parts.forEach(([, d], i) => assert.ok(got[i].includes(d)));
  }));
});

test('a sentence naming the page goes whole: no fragment of a figure or an address is left behind', () => {
  fc.assert(fc.property(dotted, word, (d, w) => {
    const out = checkVoice(`The page says ${d} ${w}. We bake daily.`).text;
    assert.equal(out, 'We bake daily.');
  }));
});

test('each order to act carries its own link, whatever other link the answer already holds', () => {
  const offered = [{ label: 'Book a table', url: 'https://book.example.com/t' }];
  const out = checkVoice('See [our menu](https://www.bakery.example/menu). You can book a table for tonight.', offered).text;
  assert.ok(out.includes('(https://book.example.com/t)'), out);
  assert.ok(out.includes('(https://www.bakery.example/menu)'), out);
  const twice = checkVoice('Book a table today. You can also book a table by phone.', offered).text;
  assert.equal(twice.split('https://book.example.com/t').length - 1, 1, twice);
  const given = checkVoice('[Book a table](https://book.example.com/t). Book a table soon.', offered).text;
  assert.equal(given.split('https://book.example.com/t').length - 1, 1, given);
});

test('an order to act whose link the answer already gives, written in another form, is not linked again', () => {
  const offered = [{ label: 'Book a table', url: 'https://book.example.com/t' }];
  for (const given of ['[Tables](https://book.example.com/t/)', 'https://BOOK.example.com/t', '[Tables](https://book.example.com/t#top)', 'https://book.example.com/t.']) {
    const out = checkVoice(`${given} Book a table today.`, offered).text;
    assert.equal(out, `${given} Book a table today.`, given);
  }
});

test('property: a link the voice check adds is written as the link check writes it, and the link check leaves it unchanged', async () => {
  const { checkLinks } = await import('../src/answer-linkcheck.js');
  const tail = fc.constantFrom('a b', 'a(b)', 'a"b', 'menu).', 'x?y=1&z=(2)', 'book,', 'café', "it's");
  fc.assert(fc.property(tail, (t) => {
    const url = `https://book.example.com/${t}`;
    const offered = [{ label: 'Book a table', url }];
    const out = checkVoice('You can book a table for tonight.', offered).text;
    const again = checkLinks(out, [url]).text;
    assert.equal(again, out, `${JSON.stringify(t)}: the link check rewrote the added link`);
  }));
});

test('property: a sentence taken out leaves the line breaks after it, and no paragraph joins the next', () => {
  const plain = fc.constantFrom('We bake daily.', 'We open at nine.', 'Bread is fresh each morning.');
  fc.assert(fc.property(plain, plain, fc.integer({ min: 1, max: 3 }), (a, b, breaks) => {
    const gap = '\n'.repeat(breaks);
    const out = checkVoice(`${a} The page does not say when we close.${gap}${b}`).text;
    assert.equal(out.slice(0, out.lastIndexOf(b)).match(/\n*$/)[0], gap, JSON.stringify(out));
  }));
});

test('property: every order to act in one sentence that has a link of its own becomes that link', () => {
  const OFFERED = [
    { label: 'Book a table', url: 'https://www.bakery.example/book' },
    { label: 'Order online', url: 'https://www.bakery.example/order' },
    { label: 'Apply now', url: 'https://www.bakery.example/jobs' },
  ];
  const acts = ['book a table', 'order online', 'apply now'];
  fc.assert(fc.property(fc.uniqueArray(fc.constantFrom(0, 1, 2), { minLength: 1, maxLength: 3 }), (order) => {
    const text = `You can ${order.map((i) => acts[i]).join(' or ')} today.`;
    const out = checkVoice(text, OFFERED).text;
    for (const i of order) assert.ok(out.includes(`[${acts[i]}](${OFFERED[i].url})`), JSON.stringify(out));
  }));
});

test('property: splitting a model reply into sentences takes time in proportion to its length', async () => {
  const { withinTime } = await import('./helpers/net.js');
  const unit = fc.stringMatching(/^[a-z.!? \n]{1,6}$/);
  fc.assert(fc.property(unit, (u) => {
    const text = u.repeat(Math.ceil(64 * 1024 / u.length));
    withinTime(() => sentences(text), 500, JSON.stringify(u));
    assert.equal(sentences(text).join(''), text);
  }), { numRuns: 60 });
});

test('an address with parentheses is read as the renderer reads it: its link is not given twice', () => {
  const url = 'https://book.example.com/t_(evening)';
  const offered = [{ label: 'Book a table', url }];
  for (const given of [`[Tables](${url})`, `[Book a table](${url})`]) {
    const out = checkVoice(`${given}. Book a table today.`, offered).text;
    assert.equal(out, `${given}. Book a table today.`, given);
  }
});

test('a sentence ending in a closing quote or bracket is a sentence of its own', async () => {
  const { sentences } = await import('../src/answer-voice.js');
  for (const close of ['"', '\u201d', '\u2019', "'", ')', ']', '\u00bb', '")']) {
    const a = `He said closing is at 6.${close}`;
    const parts = sentences(`${a} The page lists Sunday hours.`);
    assert.equal(parts.length, 2, JSON.stringify(parts));
    assert.equal(parts.join(''), `${a} The page lists Sunday hours.`);
  }
  const kept = checkVoice('He said "closing is at 6." The page lists Sunday hours.').text;
  assert.ok(kept.includes('closing is at 6.'), kept);
  assert.deepEqual(sentences('It costs 3.50 (about "4.").'), ['It costs 3.50 (about "4.").']);
});
