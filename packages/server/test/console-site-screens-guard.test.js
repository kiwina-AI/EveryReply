// A screen that reads a site's routes loads only while a site is selected: with none
// it would ask for /api/tenants/null and retry the refusal for as long as it shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const DIR = new URL('../ui/console/screens/', import.meta.url);

test('every screen whose load reads a site route guards the load with the selected site', () => {
  const screens = readdirSync(DIR).filter((n) => n.endsWith('.js'))
    .map((n) => ({ n, text: readFileSync(new URL(n, DIR), 'utf8') }))
    .filter((f) => /\.api\(/.test(f.text) && /^ {2}load\(/m.test(f.text));
  assert.ok(screens.length >= 6, `${screens.length} site screens`);
  const bad = screens.filter((f) => {
    const at = f.text.search(/^ {2}load\(/m);
    return !/currentSite\(s\)/.test(f.text.slice(at, at + 300));
  }).map((f) => f.n);
  assert.deepEqual(bad, []);
});
