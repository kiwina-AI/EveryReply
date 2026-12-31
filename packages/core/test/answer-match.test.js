// Curated-answer matching and the follow-up chips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { matchCurated, normalise, contentWords, sameWord, formsOf } from '../src/answer-match.js';
import { suggestFollowUps, menuQuestions } from '../src/answer-suggest.js';
import { timed, meetsBound } from './helpers/timing.js';

const list = (...qs) => qs.map((question, i) => ({ id: `o${i}`, question, answer: `a${i}`, in_menu: true }));

test('normalisation: lowercase, letters and digits only, whitespace collapsed; empty matches nothing', () => {
  assert.equal(normalise('  Do YOU   deliver?! '), 'do you deliver');
  assert.equal(matchCurated('?!', list('?!')), null);
  fc.assert(fc.property(fc.string(), (s) => {
    const n = normalise(s);
    return n === n.trim() && !/\s{2}/.test(n) && normalise(n) === n;
  }));
});

test('an exact curated question returns its own answer whatever the order', () => {
  const l = list('Do you deliver to Haifa?', 'Do you deliver?');
  assert.equal(matchCurated('do you deliver', l).id, 'o1');
  assert.equal(matchCurated('Do you deliver', [...l].reverse()).id, 'o1');
});

test('containment alone never fires a curated answer', () => {
  const l = list('meaning');
  assert.equal(matchCurated('do you understand what is the meaning of life?', l), null);
});

test('a one-word question does not match the shorter side of a longer entry', () => {
  const l = list('Which vegetables grow on the farm?');
  assert.equal(matchCurated('farm', l), null);
  assert.equal(matchCurated('vegetables grow farm', l).id, 'o0');
});

test('a shared word fires only when it identifies one entry; "parking" still reaches its answer', () => {
  const l = list('Do you sell bread?', 'Do you sell cakes?', 'Parking');
  assert.equal(matchCurated('what do you sell', l), null);
  assert.equal(matchCurated('parking', l).id, 'o2');
  assert.equal(matchCurated('parking nearby?', l).id, 'o2');
});

test('Hebrew particles, plurals and final letters do not hide a curated answer', () => {
  assert.ok(sameWord('המשלוחים', 'משלוח'));
  assert.ok(sameWord('בהזמנות', 'הזמנות'));
  assert.ok(sameWord('ובהזמנות', 'בהזמנות'));
  assert.ok(formsOf('לחמים').has('לחמ'));
  const l = list('משלוח עד הבית');
  assert.equal(matchCurated('יש משלוחים עד הבית?', l).id, 'o0');
  assert.equal(matchCurated('המשלוח לבית', l).id, 'o0');
});

test('the highest overlap wins, ties to the earlier entry', () => {
  const l = list('opening hours saturday', 'opening hours saturday holidays');
  assert.equal(matchCurated('opening hours saturday holidays please', l).id, 'o1');
});

test('content words are counted once', () => {
  assert.deepEqual(contentWords('bread bread bread rolls'), ['bread', 'rolls']);
});

test('the opening menu drops repeated questions and keeps list order', () => {
  const l = [...list('Do you deliver?', 'do you deliver', 'Hours?'), { question: 'Hidden', in_menu: false }];
  assert.deepEqual(menuQuestions(l, 4), ['Do you deliver?', 'Hours?']);
});

test('a chip is never a question already asked nor a restatement of this one', () => {
  const curated = list('Do you deliver?', 'Where do you deliver to?', 'Do you bake gluten-free bread?');
  const chips = suggestFollowUps({ question: 'Do you deliver?', history: [], answer: 'Yes, we deliver bread.', found: true, curated, size: 3, maxTurns: 3 });
  assert.ok(!chips.includes('Do you deliver?'));
  assert.ok(!chips.includes('Where do you deliver to?'), 'restates the current question');
});

test('when nothing was found the answer\'s words are not used', () => {
  const curated = list('What are your opening hours?', 'Do you take bookings?', 'Is the dog allowed inside?');
  const chips = suggestFollowUps({ question: 'my dog is sick', history: [], answer: 'Our opening hours and bookings are on the site.', found: false, curated, size: 3, maxTurns: 3 });
  assert.deepEqual(chips, ['Is the dog allowed inside?']);
});

test('chips stop after SUGGEST_MAX_TURNS questions; zero chips is valid when found', () => {
  const curated = list('Opening hours?');
  const history = [{ question: 'a' }, { question: 'b' }, { question: 'c' }];
  assert.deepEqual(suggestFollowUps({ question: 'hours', history, answer: '', found: true, curated, size: 3, maxTurns: 3 }), []);
  assert.deepEqual(suggestFollowUps({ question: 'parking spaces', history: [], answer: 'Yes.', found: true, curated, size: 3, maxTurns: 3 }), []);
});

test('matching is total over any text and any list (property)', () => {
  fc.assert(fc.property(fc.string(), fc.array(fc.string(), { maxLength: 6 }), (q, qs) => {
    const r = matchCurated(q, list(...qs));
    return r === null || qs.includes(r.question);
  }));
});

test('a question against many curated answers that share one word costs work in proportion to the list', () => {
  const list = Array.from({ length: 3000 }, (_, i) => ({ question: `opening hours branch${i} details` }));
  assert.equal(meetsBound(() => {
    const ms = timed(() => { for (let q = 0; q < 5; q++) matchCurated('opening times today', list); });
    return ms < 400 ? '' : `${Math.round(ms)} ms`;
  }), '');
});

test('property: the chip rule judges a question read once exactly as the match rule judges the question itself', async () => {
  const { visitorOf, wouldMatch, prepareCurated, matchCurated } = await import('../src/answer-match.js');
  const word = fc.constantFrom('bread', 'opening', 'hours', 'gluten', 'free', 'delivery', 'menu', 'table', 'לחם', 'שעות');
  const q = fc.array(word, { minLength: 1, maxLength: 5 }).map((w) => w.join(' '));
  fc.assert(fc.property(q, fc.array(q, { minLength: 1, maxLength: 6 }), (question, list) => {
    const all = prepareCurated(list.map((x) => ({ question: x })));
    const v = visitorOf(question);
    const hit = matchCurated(question, all);
    if (hit) assert.ok(all.some((e) => e.item === hit && wouldMatch(v, e, all)));
    else assert.ok(all.every((e) => !wouldMatch(v, e, all)));
  }));
});

test('property: the menu holds at most the size asked for, none when the size is zero or less', () => {
  const entry = fc.record({ question: fc.constantFrom('Hours?', 'Menu?', 'Parking?', 'Prices?', 'Delivery?'), in_menu: fc.boolean() });
  fc.assert(fc.property(fc.array(entry, { maxLength: 8 }), fc.integer({ min: -3, max: 6 }), (list, size) => {
    const out = menuQuestions(list, size);
    assert.ok(out.length <= Math.max(0, size), `${out.length} for size ${size}`);
  }));
});
