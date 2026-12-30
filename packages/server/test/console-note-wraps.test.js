// A message beside a console control wraps inside its card: no rule for an
// element that shows a note keeps it at its widest (flex:none, no shrinking,
// no wrapping). The notes are found by searching the screens, not by a list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const SCREENS = new URL('../ui/console/screens/', import.meta.url);
const CSS = new URL('../ui/console/css/', import.meta.url);

/** Every id of an element that shows a note: the nearest id before a noteView, and every id named as a message or an error. */
function noteIds() {
  const ids = new Set();
  for (const f of readdirSync(SCREENS).filter((n) => n.endsWith('.js'))) {
    const src = readFileSync(new URL(f, SCREENS), 'utf8');
    for (const m of src.matchAll(/noteView\(/g)) {
      const before = src.slice(Math.max(0, (m.index ?? 0) - 400), m.index);
      const all = [...before.matchAll(/<[a-z][\w-]*\b[^<>]*\bid="([\w-]+)"[^<>]*>/g)];
      if (all.length) ids.add(all[all.length - 1][1]);
    }
    for (const m of src.matchAll(/\bid="([\w-]*(?:msg|-error))"/g)) ids.add(m[1]);
  }
  return ids;
}

/** Every CSS rule as [selector, body], media blocks opened. */
function rules() {
  const out = [];
  for (const f of readdirSync(CSS).filter((n) => n.endsWith('.css'))) {
    const text = readFileSync(new URL(f, CSS), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) out.push([m[1].trim().replace(/^@[^{]*\{/, ''), m[2], f]);
  }
  return out;
}

test('a message beside a console control can shrink and wrap inside its card', () => {
  const ids = noteIds();
  assert.ok(ids.has('ts-period-error') && ids.size > 10, `${[...ids].join(' ')}`);
  const bad = [];
  for (const [selector, body, file] of rules()) {
    for (const part of selector.split(',')) {
      const last = part.trim().split(/\s+|>|\+|~/).pop() ?? '';
      const id = last.match(/^#([\w-]+)(?![\w-]|:empty)/)?.[1];
      if (!id || !ids.has(id) || /:empty\b/.test(last)) continue;
      if (/(^|;)\s*flex\s*:\s*none\b|flex-shrink\s*:\s*0\b|white-space\s*:\s*(nowrap|pre)\b/.test(body)) bad.push(`${file}: ${part.trim()}{${body}}`);
    }
  }
  assert.deepEqual(bad, []);
});
