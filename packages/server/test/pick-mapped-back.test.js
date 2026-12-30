// The pick's answer is mapped back to a page of the catalogue. The catalogue is listed to
// the model as "<address> - <title>" and the model is told to return the address exactly as
// it appears; an address carrying a space, as a decoded Hebrew path does, still maps back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { catalogueLines, pickedPages } from '../../../packages/core/src/answer-context.js';
import { answerApp, askAs, as } from '../../../packages/server/test/helpers/answer-app.js';
import { SITE_URL } from '../../../packages/core/test/answer-fixtures.js';
import { t } from '../../../packages/core/src/strings.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const HEBREW_PATH = `${SITE_URL}/${encodeURIComponent('שעות פתיחה')}`;
const entry = (url, title) => ({ url, title, slug: '' });

/** The line the model is shown for one page of the catalogue. */
const lineFor = (url, title) => catalogueLines([entry(url, title)]).lines[0];

test('a page whose address carries a space is listed so that the address can be read back', () => {
  const cat = catalogueLines([entry(HEBREW_PATH, 'שעות פתיחה')]);
  const listed = cat.lines[0];
  const address = listed.slice(0, listed.lastIndexOf(' - '));
  assert.equal(cat.back.get(address), HEBREW_PATH,
    `the address listed to the model maps back to the page: listed ${JSON.stringify(listed)}`);
});

test('the whole line, returned as it appears in the list, names the page it was made from', () => {
  for (const [url, title] of [
    [HEBREW_PATH, 'שעות פתיחה'],
    [`${SITE_URL}/${encodeURIComponent('תנאי שימוש')}`, 'תנאי שימוש'],
    [`${SITE_URL}/our%20bread`, 'Our Bread'],
    [`${SITE_URL}/contact`, 'Contact'],
  ]) {
    const cat = catalogueLines([entry(url, title)]);
    assert.deepEqual(pickedPages([cat.lines[0]], cat.back, []), [url],
      `the line as it appears in the list names its own page: ${JSON.stringify(cat.lines[0])}`);
  }
});

test('over every address and title, a line returned verbatim is not a lost pick', async () => {
  // Letters of the scripts a website's addresses are written in, Hebrew among them.
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789אבגדהוזחטיכלמנסעפצקרשתçéñöü'.split('');
  const words = fc.array(fc.constantFrom(...letters), { minLength: 1, maxLength: 12 }).map((cs) => cs.join(''));
  await fc.assert(fc.asyncProperty(
    fc.array(words, { minLength: 1, maxLength: 4 }), fc.array(words, { minLength: 1, maxLength: 4 }),
    async (pathWords, titleWords) => {
      const url = `${SITE_URL}/${pathWords.map((w) => encodeURIComponent(w)).join('%20')}`;
      const cat = catalogueLines([entry(url, titleWords.join(' '))]);
      return pickedPages([cat.lines[0]], cat.back, []).length === 1;
    },
  ), { numRuns: 60 });
});

test('the visitor is never told no page covers a topic the catalogue covers', async () => {
  // The played pick answers with the line exactly as the list shows it, which is what the
  // pick prompt asks for. The page is not in the reader's fixture, so a product that maps
  // the pick back reads it and fails the read; a product that loses the pick never reads.
  const app = await answerApp({
    site: { site_url: SITE_URL, site_index: [entry(HEBREW_PATH, 'שעות פתיחה'), entry(`${SITE_URL}/contact`, 'Contact')] },
    play: (kind, body) => {
      if (kind !== 'pick') return { found: true, source: HEBREW_PATH, answer: 'We open at nine.' };
      const urls = String(body.messages[1].content).split('URLS:\n')[1].split('\n').filter(Boolean);
      return { urls: [urls[0]], reasoning: '' };
    },
  });
  try {
    const r = await askAs(app, { question: 'מתי אתם פתוחים?' }, as(app, 'session'));
    assert.equal(r.status, 200, 'a question can be answered');
    assert.ok(app.reads.length > 0, 'the page the model picked is read, not lost on the way back');
    assert.notEqual(r.body.answer, t('answer.he.not-found'),
      'the visitor is not told that no page covers a topic the catalogue covers');
  } finally { await app.close(); }
});

test('one mechanism carries the pick back, and it is not defeated by a space', async () => {
  const source = await readFile(`${ROOT}packages/core/src/answer-context.js`, 'utf8');
  const lists = /export function catalogueLines/.test(source);
  assert.ok(lists, 'catalogueLines is the one place a catalogue is listed to the model');
  const spaceFree = /encodeURI|replace\(\/ \/g|%20/.test(source);
  const lenient = /lastIndexOf\(' - '\)|startsWith|slice\(0, [a-z]+\.lastIndexOf/.test(source);
  assert.ok(spaceFree || lenient,
    'the listing keeps the address free of the separator, or the mapping back reads the address out of the line');
});
