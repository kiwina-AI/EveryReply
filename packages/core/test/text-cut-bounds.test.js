// Text a person reads is cut with the one-way cut, which never ends inside a
// character written as two code units. Every cut to a bound in the product's
// source is found by search; a cut of a list, of code points, at a boundary
// found in the text, of a fixed format, or of a value nobody reads is named.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import fc from 'fast-check';
import { cutText } from '../../../packages/core/src/cut.js';
import { redactedCut } from '../../../packages/core/src/text.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Every module of the product's source, found by search. */
function modules() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  for (const pkg of readdirSync(join(ROOT, 'packages'))) {
    try { walk(join(ROOT, 'packages', pkg, 'src')); } catch { /* a package not installed here */ }
  }
  return out;
}

/** A cut of a list, of code points, at a boundary found in the text, or of a fixed format. */
const NOT_A_TEXT_BOUND = new Set([
  'packages/core/src/answer-prompt-text.js :: PROMPT_VALUE_MAX', 'packages/core/src/scope.js :: 120',
  'packages/core/src/enrich.js :: TITLE_MAX', 'packages/core/src/answer-upload.js :: NAME_MAX',
  'packages/core/src/page-links.js :: LABEL_MAX', 'packages/server/src/http/multipart.js :: FILE_NAME_MAX',
  'packages/core/src/turnstile-verify.js :: 10', 'packages/core/src/robots.js :: MAX_HINT_LINES',
  'packages/core/src/excludes.js :: MAX_RULES', 'packages/core/src/llm-json.js :: 5',
  'packages/core/src/page-links.js :: LINK_ELEMENTS_MAX', 'packages/core/src/page-model.js :: LINK_ELEMENTS_MAX',
  'packages/core/src/chunk.js :: 3', 'packages/server/src/auth/password-rule.js :: -1',
  'packages/server/src/sso/providers.js :: -1', 'packages/core/src/spend-store.js :: 10',
  'packages/core/src/spend-store.js :: 7', 'packages/core/src/try/stats.js :: 1',
  'packages/core/src/try/stats.js :: 7', 'packages/core/src/page-text.js :: 2',
  'packages/server/src/admin-socket.js :: 16', 'packages/server/src/preview/render-disk.js :: 12',
  'packages/core/src/try/keys.js :: DIGEST_CHARS',
  'packages/core/src/config.js :: 3', 'packages/core/src/spend-limit.js :: 3',
  'packages/core/src/answer-suggest.js :: 4', 'packages/core/src/cut.js :: -1',
  'packages/core/src/robots.js :: -1', 'packages/core/src/answer-tokens.js :: -1',
  'packages/core/src/excludes.js :: -1', 'packages/core/src/answer-context.js :: SEARCH_TERMS_MAX',
]);

/** A value nobody reads: a key, a ticket, a token, a pass or a dismissal key, compared or stored and never shown. */
const NOT_SHOWN = new Set([
  'packages/core/src/try/keys.js :: KEY_MAX', 'packages/server/src/sites/widget-config.js :: PA_MAX',
  'packages/server/src/answers/visitor.js :: TICKET_MAX', 'packages/server/src/services/turnstile-state.js :: 20',
  'packages/server/src/routes/preview.js :: 1000',
  'packages/server/src/browser/preview-shell.js :: 1000', 'packages/widget/src/serve.js :: 200', 'packages/widget/src/serve.js :: 1000',
  'packages/widget/src/browser/settings.js :: 1000', 'packages/widget/src/browser/settings.js :: 200',
  'packages/widget/src/browser/verify.js :: 20',
]);

const CUT = /\.slice\(0,\s*(-?\d+|[A-Za-z_$][\w$.]*)\s*\)/g;
const BOUND = /MAX|LIMIT|BUDGET|CHARS|Max|Limit|Chars/;

test('every cut of text a person reads is the one-way cut', () => {
  const found = [];
  for (const m of modules()) {
    for (const hit of m.text.matchAll(CUT)) {
      const arg = hit[1];
      if (!/^-?\d+$/.test(arg) && !BOUND.test(arg)) continue; // a boundary found in the text, not a bound
      found.push({ key: `${m.path} :: ${arg}`, path: m.path });
    }
  }
  assert.ok(found.length >= 40, `${found.length} cuts to a bound in the product's source`);
  const raw = found.filter((c) => !NOT_A_TEXT_BOUND.has(c.key) && !NOT_SHOWN.has(c.key));
  assert.deepEqual([...new Set(raw.map((c) => c.key))].sort(), [], 'a text a person reads is cut without the one-way cut');
});

test('every named exception still names a cut in the source', () => {
  const keys = new Set();
  for (const m of modules()) for (const hit of m.text.matchAll(CUT)) keys.add(`${m.path} :: ${hit[1]}`);
  const stale = [...NOT_A_TEXT_BOUND, ...NOT_SHOWN].filter((k) => !keys.has(k));
  assert.deepEqual(stale, [], 'a named exception no longer names a cut');
});

test('the one-way cut never ends inside a character written as two', () => {
  fc.assert(fc.property(
    fc.string({ unit: fc.constantFrom('a', ' ', '\u{1F370}', '\u{1D11E}', '\u05D0', '\u{10FFFF}'), maxLength: 60 }),
    fc.integer({ min: 0, max: 60 }),
    (s, max) => {
      for (const out of [cutText(s, max), redactedCut(s, max)]) {
        assert.ok(!/[\uD800-\uDBFF]$/.test(out), `a cut of ${JSON.stringify(s)} at ${max} ended inside a character`);
        assert.ok(out.length <= max, 'a cut went past its bound');
      }
    },
  ), { numRuns: 400 });
});

test("the bakery's cake name survives every bound", () => {
  // www.bakery.example names a cake with an emoji: no bound leaves half of it behind.
  const name = 'Birthday cake \u{1F370}';
  for (let max = 1; max <= name.length + 2; max++) {
    const out = cutText(name, max);
    assert.ok(!/[\uD800-\uDBFF]$/.test(out), `the cake name cut at ${max} ended inside a character`);
    assert.ok(out === name.slice(0, out.length), 'the cut changed the text it kept');
  }
  assert.equal(cutText(name, name.length), name, 'the whole name is kept at its own length');
});
