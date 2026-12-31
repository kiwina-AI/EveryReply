// A save's outcome is never written into the note its own field's save clears
// when it ends: an automatic save that shows "Saved" keeps it in a slot of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../ui/console/screens/', import.meta.url);
const AUTOSAVE = readFileSync(new URL('../ui/console/lib/autosave.js', import.meta.url), 'utf8');

test('the automatic save clears its field note when a save ends', () => {
  assert.match(AUTOSAVE, /st\.notes\[field\] = null;/, 'if the clearing goes, this rule no longer applies');
});

test('no automatic save writes a saved outcome into its own field note', () => {
  const found = [];
  for (const f of readdirSync(DIR).filter((n) => n.endsWith('.js'))) {
    const text = readFileSync(new URL(f, DIR), 'utf8');
    for (const m of text.matchAll(/autosave\((?:'[a-z-]+'|[A-Z_]+), '([a-z-]+)', async[\s\S]*?\n\}\);/g)) {
      const field = m[1];
      const own = new RegExp(`notes(?:\\.${field}|\\['${field}'\\]) = \\{ text: t\\('[a-z.-]+\\.saved'`);
      if (own.test(m[0])) found.push(`${f}: ${field}`);
    }
  }
  assert.deepEqual(found, []);
});
