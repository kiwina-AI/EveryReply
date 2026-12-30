// A change the console has sent always completes when another site is opened, and its site's record is kept current.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const UI = new URL('../ui/console/', import.meta.url).pathname;
const read = (rel) => readFileSync(join(UI, rel), 'utf8');

test('the site scope stops reads only: every request it sends goes through the one rule', () => {
  const site = read('lib/site.js');
  const scope = site.slice(site.indexOf('export function forSite'));
  const sends = [...scope.matchAll(/api\([^\n]*\{ \.\.\.opts, signal \}/g)];
  assert.deepEqual(sends.map((m) => m[0]), [], 'a request of the site scope carries the abort signal whatever its method');
  assert.match(site, /function stoppable\(opts, signal\)[\s\S]*?'GET'[\s\S]*?\{ \.\.\.opts, signal \} : opts/);
});

test('no console module updates the list of sites only while its site is open', () => {
  const files = [];
  const walk = (d) => { for (const n of readdirSync(join(UI, d), { withFileTypes: true })) { if (n.isDirectory()) walk(join(d, n.name)); else if (n.name.endsWith('.js')) files.push(join(d, n.name)); } };
  walk('.');
  assert.ok(files.length > 30, 'the search found the console modules');
  const gated = files.filter((f) => /\.paint\(\(s\) => \{[^}]*s\.sites\.find/.test(read(f)));
  assert.deepEqual(gated, [], 'a saved site\'s record is left stale once another site is open');
});

test('the private-folder maker leaves a system folder or a shared root itself as it is', () => {
  const text = readFileSync(new URL('../src/util/private-dir.js', import.meta.url), 'utf8');
  assert.match(text, /\[\.\.\.trees, \.\.\.\(await resolvedToo\(SHARED_ROOTS\)\)\]\.includes\(real\)/);
  assert.match(text, /const trees = await resolvedToo\(NEVER_TREES\);/);
});
