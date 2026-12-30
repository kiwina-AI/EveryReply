// class-wide case: every call into the model client is found by searching
// the source; each calling module must have a runner here that feeds the table
// of known-bad outputs through that path and sees deliverAnswer's result. A new
// call site without a runner fails this test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { answerQuestion } from '../src/answer-pipeline.js';
import { draftStarter } from '../src/answer-starter.js';
import { t } from '../src/strings.js';
import { bakerySite, stubModel, readFixture, KNOWN_BAD, SITE_URL } from './answer-fixtures.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function sources(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (n === 'node_modules' || n.startsWith('.')) continue;
    if (statSync(p).isDirectory()) sources(p, out);
    else if (n.endsWith('.js')) out.push(p);
  }
  return out;
}

/** Files that call the model client (a `.complete(` call), outside the adapter itself. */
function modelCallers() {
  const files = readdirSync(join(ROOT, 'packages')).flatMap((pkg) => {
    try { return sources(join(ROOT, 'packages', pkg, 'src')); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  });
  return files.filter((f) => /\.complete\(/.test(readFileSync(f, 'utf8')) && !f.endsWith(join('core', 'src', 'llm.js')))
    .map((f) => relative(ROOT, f).split('\\').join('/'));
}

/** One runner per path: model output text in, the text a reader would be shown out. */
const RUNNERS = {
  'packages/core/src/answer-pipeline.js': async (text) => {
    const r = await answerQuestion({ site: bakerySite(), question: 'How do I contact you?', history: [], curated: [], documents: [], searchLimit: 400 },
      { model: () => stubModel({ answer: { found: true, source: `${SITE_URL}/contact`, answer: text } }), readPage: readFixture });
    return { shown: r.answer, refused: r.found === false && r.answer === t('answer.en.not-found') };
  },
  'packages/core/src/answer-starter.js': async (text) => {
    const r = await draftStarter({ site: bakerySite() }, { model: () => stubModel({ items: [{ question: 'How do I contact you?', answer: text, url: `${SITE_URL}/contact` }] }), readPage: readFixture });
    return { shown: r.items.map((i) => i.answer).join('\n'), refused: r.items.length === 0 };
  },
};

test('every module calling the model has a path runner', () => {
  const callers = modelCallers();
  assert.ok(callers.length >= 2, 'the search found the model calls');
  for (const f of callers) assert.ok(RUNNERS[f], `${f} calls the model and has no runner in this test`);
  for (const f of callers) assert.match(readFileSync(join(ROOT, f), 'utf8'), /deliverAnswer\(/, `${f} must pass model output through deliverAnswer`);
});

for (const bad of KNOWN_BAD) {
  test(`"${bad.name}" is neutralised on every path`, async () => {
    for (const f of modelCallers()) {
      const r = await RUNNERS[f](bad.text);
      for (const s of bad.absent ?? []) assert.ok(!r.shown.includes(s), `${f}: ${bad.name} survived`);
      if (!r.refused) for (const s of bad.present ?? []) assert.ok(r.shown.includes(s), `${f}: ${s} missing`);
      assert.equal(r.refused, bad.refused, `${f}: ${bad.name} refused=${r.refused}`);
    }
  });
}
