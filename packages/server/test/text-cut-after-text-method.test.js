// A text made by a text method is cut with cutText: a plain slice can split a character in two.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../../', import.meta.url).pathname;
function files(dir, out = []) {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n === 'test' || n === 'vendor') continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out); else if (n.endsWith('.js')) out.push(p);
  }
  return out;
}
// trim(), join(...), normQuestion(...), withoutKeys(...), a query parameter read and similar text makers, then .slice(0, n).
const CUT_AFTER_TEXT = /(?:\.trim\(\)|\.join\([^)]*\)|\.replace\([^()]*(?:\([^)]*\))?[^()]*\)|\b(?:normQuestion|withoutKeys|String|q|firstOf)\([^()]*\)|searchParams\.get\([^()]*\))\.slice\(0,/;

/** Cuts of text that holds only ASCII by construction, with the reason. */
const ASCII_ONLY = new Map([
  ['packages/core/src/cut.js', 'the one cut itself'],
  ['packages/core/src/hmac.js', 'hexadecimal digits'],
  ['packages/server/src/services/turnstile-state.js', 'letters, digits and hyphens only, kept by the replace before the cut'],
  ['packages/widget/src/browser/verify.js', 'letters, digits and hyphens only, kept by the replace before the cut'],
]);

test('the search sees a query parameter cut with a plain slice', () => {
  for (const line of ["key: q('key').slice(0, 200),", "const held = firstOf(req.query?.pa).slice(0, 1000);", "u.searchParams.get('t').slice(0, 9)"]) assert.match(line, CUT_AFTER_TEXT, line);
});

test('no text made by a text method is cut with a plain slice', () => {
  const all = readdirSync(join(ROOT, 'packages')).flatMap((pkg) => ['src', 'ui']
    .map((d) => join(ROOT, 'packages', pkg, d)).filter((d) => { try { return statSync(d).isDirectory(); } catch { return false; } }))
    .flatMap((d) => files(d));
  assert.ok(all.length > 100, `${all.length} files`);
  const bad = [];
  for (const f of all) readFileSync(f, 'utf8').split('\n').forEach((line, i) => { if (CUT_AFTER_TEXT.test(line) && !ASCII_ONLY.has(f.slice(ROOT.length))) bad.push(`${f.slice(ROOT.length)}:${i + 1}: ${line.trim().slice(0, 100)}`); });
  assert.deepEqual(bad, []);
});
