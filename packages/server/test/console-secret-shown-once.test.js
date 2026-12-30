// A secret the console is given to show once (a new API key) is held in one screen
// field, and leaving the screen clears that field: coming back never shows it again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../ui/console/', import.meta.url).pathname;
const files = [];
const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
walk(ROOT);

test('every field a response secret is kept in is one that leaving a screen clears', () => {
  const kept = new Set();
  for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/\{[^{}]*\b(\w+): r\.key\b/g)) kept.add(m[1]);
  assert.ok(kept.size > 0, 'no screen keeps a new key');
  const screen = readFileSync(join(ROOT, 'lib/screen.js'), 'utf8');
  const leave = /export function leaveScreen\([^)]*\) \{([\s\S]*?)\n\}/.exec(screen)?.[1] ?? '';
  for (const field of kept) assert.match(leave, new RegExp(`st\\.${field} = null`), `${field} survives leaving its screen`);
  const routing = readFileSync(join(ROOT, 'shell/routing.js'), 'utf8');
  assert.match(routing, /leaveScreen\(s, s\.screen\)/, 'changing screen leaves the one shown');
});
