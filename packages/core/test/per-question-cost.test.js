// What one question costs grows no faster than the lists it is answered from.
// Subjects are found by search: every pipeline function given a list the operator
// or the website fills is measured at two sizes, and one left unmeasured fails the
// first case by name. The second case reads the cost: a list four times longer
// may cost about four times as much, never sixteen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchCurated } from '../src/answer-match.js';
import { visibleCatalogue } from '../src/excludes.js';
import { siteLanguage, searchDocuments, catalogueLines, linkList } from '../src/answer-context.js';
import { meetsBound } from './helpers/timing.js';

const SITE = 'https://www.bakery.example';
const RULES = ['/admin', '/cart*'];

/** One measured subject: a list of n entries of the shape the function takes, and one call. */
const MEASURED = Object.freeze({
  matchCurated: {
    list: (n) => Array.from({ length: n }, (_, i) => ({ question: `opening hours branch${i} details` })),
    run: (list) => matchCurated('opening times today', list),
  },
  searchDocuments: {
    list: (n) => Array.from({ length: n }, (_, i) => ({ name: `menu${i}.pdf`, chunks: [{ header: `Branch ${i}`, text: `opening hours of branch ${i} and the bread baked there` }] })),
    run: (list) => searchDocuments('opening times today', list),
  },
  visibleCatalogue: {
    list: (n) => Array.from({ length: n }, (_, i) => ({ url: `${SITE}/page${i}` })),
    run: (list) => visibleCatalogue(list, RULES, 400),
  },
  catalogueLines: {
    list: (n) => Array.from({ length: n }, (_, i) => ({ url: `${SITE}/page${i}`, slug: `page${i}`, title: `Page ${i}` })),
    run: (list) => catalogueLines(list),
  },
  linkList: {
    list: (n) => Array.from({ length: n }, (_, i) => ({ url: `${SITE}/link${i}`, text: `Branch ${i}` })),
    run: (list) => linkList(list, [], RULES),
  },
  siteLanguage: {
    list: (n) => Array.from({ length: n }, (_, i) => ({ url: `${SITE}/page${i}`, title: `Page ${i}` })),
    run: (list) => siteLanguage(list),
  },
});

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** Calls the search finds whose argument is one entry of a list, not the list. */
const ONE_ENTRY_NOT_THE_LIST = Object.freeze({
  curatedReply: 'receives the one curated answer the match returned, never the list',
});

const PIPELINE = readFileSync(join(ROOT, 'packages/core/src/answer-pipeline.js'), 'utf8');
const LIST_ARGUMENT = /\b(curated|documents|index|visible|site_links|site_index)\b/;

test('every function the answer pipeline calls with a list of its own is measured here', () => {
  const called = new Set();
  for (const m of PIPELINE.matchAll(/\b([a-z][A-Za-z0-9]*)\(([^();]*)\)/g)) {
    if (LIST_ARGUMENT.test(m[2])) called.add(m[1]);
  }
  assert.ok(called.size >= 4, `${[...called].join(', ')}`);
  const imported = new Set([...PIPELINE.matchAll(/import \{([^}]*)\} from/g)].flatMap((m) => m[1].split(',').map((x) => x.trim())));
  const subjects = [...called].filter((name) => imported.has(name));
  assert.ok(subjects.length >= 4, `${subjects.join(', ')}`);
  assert.deepEqual(subjects.filter((name) => !MEASURED[name] && !ONE_ENTRY_NOT_THE_LIST[name]), [], 'a per-question call over a list with no measurement here');
});

/** The quickest of three runs of five questions, in milliseconds. */
function cost(subject, n) {
  const list = subject.list(n);
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    const started = performance.now();
    for (let q = 0; q < 5; q++) subject.run(list);
    best = Math.min(best, performance.now() - started);
  }
  return best;
}

test('a list four times longer costs about four times as much, never sixteen', () => {
  const grown = [];
  for (const [name, subject] of Object.entries(MEASURED)) {
    const missed = meetsBound(() => {
      const small = cost(subject, 750);
      const large = cost(subject, 3000);
      // The floor keeps a measurement of a few microseconds from deciding anything.
      const allowed = Math.max(4 * small * 2, small + 25);
      return large > allowed ? `${name}: ${Math.round(small)} ms at 750 and ${Math.round(large)} ms at 3,000` : '';
    });
    if (missed) grown.push(missed);
  }
  assert.deepEqual(grown, []);
});

test('property: a document search weighs at most its first SEARCH_TERMS_MAX distinct terms, whatever the question length', async () => {
  const fc = (await import('fast-check')).default;
  const { searchDocuments, SEARCH_TERMS_MAX } = await import('../src/answer-context.js');
  const word = fc.stringMatching(/^[a-z]{3,8}$/);
  const case_ = fc.uniqueArray(word, { minLength: 1, maxLength: 120, size: 'max' }).chain((terms) => fc.tuple(fc.constant(terms),
    fc.array(fc.array(fc.oneof(word, fc.constantFrom(...terms)), { maxLength: 30 }), { minLength: 1, maxLength: 6 })));
  fc.assert(fc.property(case_, ([terms, chunks]) => {
    const docs = [{ name: 'menu.pdf', chunks: chunks.map((ws, i) => ({ header: `part ${i}`, text: ws.join(' ') })) }];
    const head = terms.slice(0, SEARCH_TERMS_MAX);
    assert.deepEqual(searchDocuments(terms.join(' '), docs), searchDocuments(head.join(' '), docs));
  }), { numRuns: 200 });
});
