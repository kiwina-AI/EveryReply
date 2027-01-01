// A Limits field is remembered as saved in the form the screen shows the stored value in: a
// spending amount typed "2.5" and shown "2.50" is not sent again when the field loses focus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SCREEN = readFileSync(new URL('../ui/console/screens/limits.js', import.meta.url), 'utf8');

test('every Limits autosave returns the stored value in the form the field is seeded with', () => {
  const saves = [...SCREEN.matchAll(/autosave\(SCREEN, '([a-z]+)', async \(scope, value\) => ([\s\S]*?)\n\}\);|autosave\(SCREEN, '([a-z]+)', async \(scope, value\) => ([^\n]*)\);\n/g)];
  assert.ok(saves.length >= 2, 'the Limits autosaves were not found');
  for (const m of saves) {
    const field = m[1] ?? m[3], body = m[2] ?? m[4];
    const seeded = SCREEN.match(new RegExp(`seed\\(s, SCREEN, '${field}', (\\w+)\\(d\\)\\)`))?.[1];
    assert.ok(seeded, `${field} is not seeded through a named form`);
    assert.doesNotMatch(body, /return value;/, `${field} remembers the typed value`);
    assert.match(body, new RegExp(`${seeded}\\(await put\\(`), `${field} is not remembered in the seeded form`);
  }
});
