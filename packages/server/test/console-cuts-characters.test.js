// The console cuts a text a person reads by characters, never by UTF-16 units:
// every slice to a fixed length or bound in the console's own modules is found
// by search, and each is a cut of an array of characters or is named here as a
// cut of something nobody reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const UI = join(ROOT, 'packages/server/ui');

/** A cut of a value nobody reads, or of a list. */
const NOT_TEXT = new Set([
  'packages/server/ui/serve.js :: slice(0, 16)', // a hex digest
  'packages/server/ui/console/lib/preview-renewal.js :: slice(0, 1000)', // a ticket handed back unread
  'packages/server/ui/console/shell/try-drawer.js :: slice(-6)', // a list of turns
]);

function files() {
  const out = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      if (n === 'vendor' || n === 'assets' || n.startsWith('.')) continue;
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p); else if (n.endsWith('.js')) out.push(p);
    }
  };
  walk(UI);
  return out;
}

const CUT = /\.slice\((?:0,\s*(?:\d+|[A-Za-z_$][\w$.]*(?:MAX|LIMIT|Max|Limit)[\w$]*)|-\d+)\)/g;

test('every console cut to a length cuts characters', () => {
  const found = [];
  for (const f of files()) {
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(CUT)) {
      const line = text.slice(text.lastIndexOf('\n', m.index) + 1, m.index);
      if (/\bArray\.from\(|\bchars\b/.test(line)) continue;
      found.push(`${relative(ROOT, f).split('\\').join('/')} :: ${m[0].slice(1)}`);
    }
  }
  const raw = found.filter((k) => !NOT_TEXT.has(k));
  assert.deepEqual(raw, [], 'a text a person reads is cut by UTF-16 units');
  const stale = [...NOT_TEXT].filter((k) => !found.includes(k));
  assert.deepEqual(stale, [], 'a named cut is no longer in the source');
});

