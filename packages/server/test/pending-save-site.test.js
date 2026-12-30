// A save still waiting to go out belongs to the site it was made on and to the
// field it was typed in: the shared mechanism holds one entry per site and per
// field, and nothing but the page closing carries out the saves of other fields.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CONSOLE = join(ROOT, 'packages', 'server', 'ui', 'console');
const autosaveText = () => readFileSync(join(CONSOLE, 'lib', 'autosave.js'), 'utf8');

/** Every module of the console, found by search. */
function modules() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  walk(CONSOLE);
  return out;
}

test('the shared mechanism holds a pending save per site as well as per field', () => {
  const text = autosaveText();
  const m = /function key\(([^)]*)\)\s*\{([^}]*)\}/.exec(text);
  assert.ok(m, 'the shared mechanism makes a key for each pending save');
  const [names, body] = [m[1].split(',').map((s) => s.trim()), m[2]];
  assert.ok(names.includes('site'), `the key of a pending save is made from ${m[1]} and not from the site`);
  assert.ok(/\bsite\b/.test(body), 'the site is taken but not put into the key');
  for (const other of ['screen', 'field']) {
    assert.ok(names.includes(other), `the key of a pending save is made without the ${other}`);
  }
});

test('every pending save is made under a key that names its site', () => {
  const text = autosaveText();
  const sets = [...text.matchAll(/pending\.set\(([^,]*),/g)].map((h) => h[1].trim());
  assert.ok(sets.length >= 1, `${sets.length} places hold a pending save`);
  const bad = sets.filter((k) => !/key\(/.test(k) || !/\bsite\b/.test(k)).map((k) => `a pending save is held under ${k}`);
  assert.deepEqual(bad, [], 'a pending save is held under a key that does not name its site');
});

test('leaving a field carries out that field alone', () => {
  const text = autosaveText();
  // The handlers a field installs: none of them may carry out the whole table.
  const handlers = /return \{([\s\S]*?)\n  \};/.exec(text);
  assert.ok(handlers, 'the mechanism returns the handlers of a field');
  assert.ok(!/flushAll/.test(handlers[1]), "a field's own handler carries out the saves of every other field");
  assert.match(handlers[1], /flushMine|flush\(/, 'a field carries out its own save');
  // The whole table is carried out only when the page is closing or hidden.
  for (const line of text.split('\n')) {
    if (!/\bflushAll\b/.test(line) || /function flushAll/.test(line)) continue; // its own declaration
    assert.match(line, /pagehide|visibilitychange|hidden/, `the whole table is carried out at ${line.trim().slice(0, 60)}`);
  }
});

test('no console module keeps a pending save of its own beside the mechanism', () => {
  const bad = modules().filter((m) => !m.path.endsWith('lib/autosave.js'))
    .filter((m) => /\bpending\s*=\s*new Map\(|\bpending\s*=\s*\{/.test(m.text))
    .map((m) => `${m.path}: a pending save is kept beside the shared mechanism`);
  assert.deepEqual(bad, [], 'a screen keeps pending saves of its own');
});
