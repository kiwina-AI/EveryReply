// The voice check over generated answers: it only removes, it never names a holder of the fact,
// and an answer that already speaks as the business passes unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { checkVoice } from '../src/answer-voice.js';

const clean = fc.constantFrom('We open at 8.', 'Our loaves cost 18 shekels.', 'Call 020-7946-0123.', 'Prices apply to all items.',
  'We deliver on Sundays!', '[Order online](https://order.example.com/a) today.', 'Is that the menu?');
const holder = fc.tuple(fc.constantFrom('The page', 'Our website', 'The site', 'This page', 'The source'),
  fc.constantFrom('mentions', 'says', 'states', 'lists', 'shows', 'does not mention')).map(([h, v]) => `${h} ${v} a promotion.`);

test('a clean answer passes unchanged', () => {
  fc.assert(fc.property(fc.array(clean, { minLength: 1, maxLength: 6 }), (parts) => {
    const text = parts.join(' ');
    return checkVoice(text).text === text;
  }));
});

test('a sentence naming a holder never survives and the rest is kept in order', () => {
  fc.assert(fc.property(fc.array(fc.oneof(clean, holder), { minLength: 1, maxLength: 6 }), (parts) => {
    const out = checkVoice(parts.join(' ')).text;
    assert.ok(!/\b(page|site|website|source)\s+(mentions|says|states|lists|shows|does not)/i.test(out), out);
    const kept = parts.filter((p) => !/^(The|Our|This) /.test(p) || /^Our loaves/.test(p));
    assert.equal(out.trim(), kept.join(' ').trim());
  }));
});

test('the check only removes: every kept character comes from the answer, in order', () => {
  fc.assert(fc.property(fc.string({ maxLength: 300 }), (s) => {
    const out = checkVoice(s).text;
    let i = 0;
    for (const ch of out) { const j = s.indexOf(ch, i); if (j < 0 && ch.toLowerCase() === ch) return false; i = j < 0 ? i : j + 1; }
    return out.length <= s.length;
  }));
});

test('property: an offered address the answer already gives is never added again, whatever characters it holds', async () => {
  const { deliverAnswer } = await import('../src/answer.js');
  const tail = fc.constantFrom('a_(b)', 'menu (spring)', "it's", 'a[1]', 'café', 'x%20y', 'plain');
  fc.assert(fc.property(tail, (t) => {
    const u = `https://book.example.com/${t}`;
    const href = new URL(u).href;
    const d = deliverAnswer(`You can book a table at ${href} today.`, { allowed: [href], offered: [{ url: href, label: 'Book a table' }], grounds: '' });
    const links = (d.answer.match(/https:\/\/book\.example\.com\//g) ?? []).length;
    assert.equal(links, 1, d.answer);
  }));
});

test('an order to act gets its own link whatever link its own sentence already holds, and a linked order is left as it is', () => {
  const offered = [{ label: 'Book a table', url: 'https://book.bakery.example/t' }];
  const menu = '[the menu](https://www.bakery.example/menu)';
  const one = checkVoice(`See ${menu} or book a table for tonight.`, offered).text;
  assert.equal(one, `See ${menu} or [book a table](https://book.bakery.example/t) for tonight.`);
  const two = checkVoice(`See ${menu}. You can book a table for tonight.`, offered).text;
  assert.ok(two.includes('[book a table](https://book.bakery.example/t)'), two);
  const own = `You can [book a table](https://book.bakery.example/t) tonight.`;
  assert.equal(checkVoice(own, offered).text, own);
});

test('property: the voice check counts as a link exactly what the renderer draws as one', async () => {
  const { renderAnswerHtml } = await import('../src/answer-links.js');
  const target = fc.constantFrom('https://www.bakery.example/m', ' https://www.bakery.example/m', 'https://www.bakery.example/m ', ' https://www.bakery.example/m ');
  fc.assert(fc.property(target, (t) => {
    const text = `Our menu is [here](${t}). You can order online now.`;
    const drawn = /<a /.test(renderAnswerHtml(text));
    const kept = checkVoice(text, []).text.includes('order online now');
    assert.equal(kept, drawn, t);
  }));
});

test('property: an order to act leans only on links the delivered answer still holds, never on a sentence taken out', () => {
  const book = 'https://book.bakery.example/t';
  const offered = [{ label: 'Book a table', url: book }];
  const holder = fc.constantFrom('The page says', 'Our website mentions', 'According to the site,');
  fc.assert(fc.property(holder, fc.boolean(), (h, offer) => {
    const text = `${h} prices change: [Book a table](${book}). Book a table today.`;
    const out = checkVoice(text, offer ? offered : []).text;
    const hasLink = /\[[^\]]+\]\(https?:\/\/[^)\s]+\)/.test(out);
    if (/book a table today/i.test(out)) assert.ok(hasLink, out);
  }));
});

test('property: a lead-in taken off never re-cases a name that has a capital of its own', () => {
  fc.assert(fc.property(fc.constantFrom('eBay', 'iPhone', 'iOS', 'macOS', 'pH', 'mRNA', "o'Neill's"), fc.constantFrom('The page says that ', 'The site mentions that '), (name, lead) => {
    const r = checkVoice(`${lead}${name} is sold here.`);
    assert.ok(r.text.startsWith(`${name} is sold here.`), r.text);
  }));
  assert.ok(checkVoice('The page says that bread is baked daily.').text.startsWith('Bread is baked daily.'));
});

test('property: whether an order with no link of its own is kept never depends on where in the answer the linked order stands', async () => {
  const fc = (await import('fast-check')).default;
  const offered = [{ label: 'Book a table', url: 'https://www.bakery.example/table' }];
  const plain = fc.constantFrom('You can apply online.', 'Please register today.', 'Subscribe now for news.');
  const linked = fc.constantFrom('You can book a table for tonight.', 'Book a table at any time.');
  fc.assert(fc.property(plain, linked, (p, l) => {
    const first = checkVoice(`${p} ${l}`, offered).text;
    const last = checkVoice(`${l} ${p}`, offered).text;
    assert.equal(first.includes(p), last.includes(p), `${first} | ${last}`);
    assert.ok(first.includes(p), 'an answer that links somewhere keeps every order');
  }));
});

test('property: an answer that gives a bare address links somewhere, and keeps its orders to act', async () => {
  const fc = (await import('fast-check')).default;
  const { checkVoice: voice } = await import('../src/answer-voice.js');
  const { renderAnswerHtml } = await import('../src/answer-links.js');
  const order = fc.constantFrom('You can order online.', 'Please book a table.', 'You can reserve a seat.');
  const path = fc.stringMatching(/^[a-z0-9/-]{0,20}$/);
  fc.assert(fc.property(order, path, fc.boolean(), (act, p, first) => {
    const address = `https://shop.bakery.example/${p}`;
    const text = first ? `Visit ${address}\n\n${act}` : `${act}\n\nVisit ${address}`;
    assert.match(renderAnswerHtml(text), /<a /, 'the renderer draws no link');
    assert.ok(voice(text).text.includes(act), `${JSON.stringify(text)}: the order was taken out of an answer that links`);
  }), { numRuns: 300 });
});
