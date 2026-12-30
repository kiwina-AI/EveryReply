// A text is cut by cutText or by code points (Array.from(...).join('')), never
// by a plain slice over UTF-16 units, which leaves half a character behind.
// Subjects are found by search: every cut to a bound in the source; one neither
// a code-point cut nor named here fails the first case. The named maps say why a
// cut carries no text a reader or a provider ever sees.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { fileURLToPath } from 'node:url';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Every source file of the product, found by search. */
function sourceFiles() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  for (const pkg of ['core', 'server']) walk(join(ROOT, 'packages', pkg, 'src'));
  return out;
}

/** A cut of a list, not of a text: half an entry cannot be left behind. */
const NOT_TEXT = new Set([
  'packages/core/src/page-model.js :: LINK_ELEMENTS_MAX',
  'packages/core/src/page-links.js :: LINK_ELEMENTS_MAX',
  'packages/core/src/excludes.js :: MAX_RULES',
  'packages/core/src/robots.js :: MAX_HINT_LINES',
  'packages/core/src/answer-context.js :: SEARCH_TERMS_MAX',
]);

/** A value nobody reads: an identifier, a ticket or a key, stored or compared and never shown. */
const NOT_SHOWN = new Set([
  'packages/core/src/store-rules.js :: SESSION_ID_MAX',
  'packages/core/src/try/keys.js :: KEY_MAX',
  'packages/server/src/sites/widget-config.js :: PA_MAX',
  'packages/server/src/sites/attention.js :: KEY_TEXT_MAX',
  'packages/server/src/answers/visitor.js :: TICKET_MAX',
  'packages/server/src/answers/visitor.js :: SESSION_MAX',
  'packages/server/src/routes/overview.js :: DISMISSAL_KEY_MAX',
]);

const CUT = /\.slice\(0,\s*|\bcutText\(/g;
const BOUND = /\b([A-Za-z0-9_$]*(?:MAX|LIMIT|BUDGET|Max|Limit|Budget)[A-Za-z0-9_$]*)\b/;

/** The argument of a call, from the character after its opening bracket. */
function argument(text, from) {
  let depth = 1;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') { depth -= 1; if (depth === 0) return text.slice(from, i); }
  }
  return '';
}

/** Every cut to a bound in the source, with whether it cuts code points. */
function cuts() {
  const found = [];
  for (const f of sourceFiles()) {
    for (const m of f.text.matchAll(CUT)) {
      const at = m.index ?? 0;
      const arg = argument(f.text, at + m[0].length);
      const bound = BOUND.exec(arg);
      if (!bound) continue;
      const before = f.text.slice(Math.max(0, at - 90), at);
      const after = f.text.slice(at, at + 90);
      const codePoints = m[0].startsWith('cutText') || (/Array\.from\([^;\n]*$/.test(before) && after.includes(".join('')"));
      found.push({ key: `${f.path} :: ${bound[1]}`, path: f.path, bound: bound[1], codePoints });
    }
  }
  return found;
}

test('every text cut to a bound cuts characters, not UTF-16 units', () => {
  const found = cuts();
  assert.ok(found.length >= 20, `${found.length} cuts to a bound in the source`);
  const raw = found.filter((c) => !c.codePoints && !NOT_TEXT.has(c.key) && !NOT_SHOWN.has(c.key));
  assert.deepEqual([...new Set(raw.map((c) => c.key))].sort(), [],
    'a text cut to a bound by a plain slice: cutText cuts it whole');
});

test('every named map entry is a cut the search still finds', () => {
  const keys = new Set(cuts().map((c) => c.key));
  const stale = [...NOT_TEXT, ...NOT_SHOWN].filter((k) => !keys.has(k));
  assert.deepEqual(stale, [], 'a named cut is no longer in the source');
});

/** Text cutters driven here, by the name each is reached under. */
const MEASURED = {
  'the closed-hours message an operator stores': async (text) => {
    const { sanitiseHours } = await import('../../../packages/core/src/hours.js');
    const r = sanitiseHours({ mode: 'always', tz: 'Asia/Jerusalem', windows: [], message: text });
    return r.ok ? r.hours.message : '';
  },
  'the closed-hours message a visitor reads': async (text) => {
    const { closedMessage } = await import('../../../packages/core/src/hours.js');
    return String(closedMessage({ mode: 'always', tz: 'Asia/Jerusalem', windows: [], message: text }) ?? '');
  },
  'the cause of a page that could not be read': async (text) => {
    const { causeOf } = await import('../../../packages/core/src/read-failure.js');
    return String(causeOf({ code: 'other', message: text }) ?? '');
  },
  'an answer delivered with its cut-off note': async (text) => {
    const { deliverAnswer } = await import('../../../packages/core/src/answer.js');
    const d = deliverAnswer(text, { allowed: [], failed: [], grounds: '', citable: [], source: null,
      found: true, notFound: null, cutOff: 'note', truncated: true });
    return d.answer;
  },
};

const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

test('property: a text past every bound keeps every character whole', async () => {
  for (const [name, run] of Object.entries(MEASURED)) {
    const sizes = [];
    await fc.assert(fc.asyncProperty(fc.nat(3), fc.integer({ min: 1, max: 4 }), async (pad, mult) => {
      const text = 'a'.repeat(pad) + '\u{1F35E}'.repeat(20_000 * mult);
      const out = await run(text);
      sizes.push(out.length);
      assert.ok(!LONE.test(out), `${name}: half a character is left behind`);
    }), { numRuns: 8 });
    assert.ok(sizes.some((n) => n > 0), `${name} returned nothing`);
  }
});

test("the bakery's closed-hours message in emoji keeps its characters", async () => {
  const { sanitiseHours } = await import('../../../packages/core/src/hours.js');
  const message = 'Closed for the holiday ' + '\u{1F35E}'.repeat(400);
  const r = sanitiseHours({ mode: 'always', tz: 'Asia/Jerusalem', windows: [], message });
  assert.ok(r.ok);
  assert.ok(!LONE.test(r.hours.message), 'half a character is left behind');
});
