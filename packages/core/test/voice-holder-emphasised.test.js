// A sentence naming the holder of a fact is taken out whatever emphasis its words carry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { checkVoice } from '../src/answer-voice.js';

const plainSentence = 'The page says that we open at nine.';
const wraps = fc.constantFrom((w) => `**${w}**`, (w) => `*${w}*`, (w) => `_${w}_`, (w) => `__${w}__`, (w) => w);

test('property: emphasis on any word of a holder sentence never keeps it', () => {
  const plainKept = checkVoice(`${plainSentence} Our loaves are fresh.`).text;
  assert.ok(!plainKept.includes('The page'), plainKept);
  fc.assert(fc.property(wraps, wraps, wraps, (a, b, c) => {
    const s = `${a('The')} ${b('page')} ${c('says')} that we open at nine.`;
    const out = checkVoice(`${s} Our loaves are fresh.`).text;
    assert.ok(!/page/.test(out), out);
    assert.ok(out.includes('Our loaves are fresh.'), out);
  }));
});
