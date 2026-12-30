// The page's own classes (a scroll lock among them) follow state in one place:
// a screen that set them itself would leave them set when the operator moves on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../ui/console/', import.meta.url).pathname;
const files = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : n.endsWith('.js') ? [p] : [];
});

test('only the shell sets the page body classes', () => {
  const setters = files(ROOT).filter((f) => /\bbody\.classList\b|\bbody\.className\b/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(setters.map((f) => f.slice(ROOT.length)), ['shell/app.js']);
});

test('a screen that holds the page names itself as the open screen', () => {
  for (const f of files(join(ROOT, 'screens'))) {
    const m = /locksPage\(s\) \{([^\n]*)\}/.exec(readFileSync(f, 'utf8'));
    if (m) assert.match(m[1], /s\.screen === '[a-z-]+'/, f);
  }
});
