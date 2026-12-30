// A save still waiting to go out is kept for the site it was made on: a change
// on one website never cancels or carries over the pending save of another.
// The screens that hold a save on a timer are found by search.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const SCREENS = fileURLToPath(new URL('../../../packages/server/ui/console/screens/', import.meta.url));
const LIB = fileURLToPath(new URL('../../../packages/server/ui/console/lib/', import.meta.url));

/** Every console screen, found by search. */
function screens() {
  return readdirSync(SCREENS).filter((n) => n.endsWith('.js'))
    .map((n) => ({ path: `packages/server/ui/console/screens/${n}`, text: readFileSync(join(SCREENS, n), 'utf8') }));
}

/** The text of each setTimeout callback in a screen, read to its closing brace. */
function timedWork(text) {
  const out = [];
  for (const m of text.matchAll(/setTimeout\(/g)) {
    let depth = 0, i = m.index + m[0].length, start = i;
    for (; i < text.length; i++) {
      const c = text[i];
      if (c === '(' || c === '{') depth++;
      else if (c === ')' || c === '}') { if (depth === 0) break; depth--; }
      else if (c === ',' && depth === 0) break;
    }
    out.push(text.slice(start, i));
  }
  return out;
}

test('every screen that holds a save on a timer holds one for each site', () => {
  const all = screens();
  assert.ok(all.length >= 10, `${all.length} console screens`);
  // A timer that carries a save out, not a timer that reads the screen again.
  const holders = all.filter((f) => timedWork(f.text).some((w) => /queued\(|patchSite\(|method: '(?:POST|PUT|PATCH)'/.test(w)));
  assert.ok(holders.length >= 1, `${holders.length} screens carry a save out on a timer`);
  const bad = [];
  for (const f of holders) {
    // A single slot at the top of the module is one save for every site at once.
    for (const m of f.text.matchAll(/^(?:let|var)\s+(\w*timer\w*|\w*pending\w*|\w*save\w*)\s*=\s*(?!new Map)/gim)) {
      bad.push(`${f.path}: ${m[1]} is held for every site at once`);
    }
  }
  assert.deepEqual(bad.sort(), [], 'a pending save is held in one slot for every site');
});

test('the shared autosave mechanism keys every pending save by its site', () => {
  const text = readFileSync(join(LIB, 'autosave.js'), 'utf8');
  assert.match(text, /new Map\(\)|Map\(/, 'the autosave mechanism holds no table of its own');
  const single = [...text.matchAll(/^(?:let|var)\s+(\w*timer\w*|\w*pending\w*)\s*=\s*(?!new Map)/gim)].map((m) => m[1]);
  assert.deepEqual(single, [], 'the shared autosave mechanism holds a pending save in one slot for every site');
});

test("the opening-hours screen of the console keeps a save for each site", () => {
  const hours = readFileSync(join(SCREENS, 'hours.js'), 'utf8');
  assert.match(hours, /timers\s*=\s*new Map\(\)|timers\.set\(/, 'the opening-hours screen holds one pending save for every site');
  assert.ok(/clearTimeout\(timers\.get\(/.test(hours), 'the opening-hours screen cancels a save of another site');
});

test('a pending save forgets its timer when the timer fires, never from inside the queued save, where the slot may hold a newer timer', () => {
  const bad = [];
  let seen = 0;
  for (const f of screens()) {
    for (const w of timedWork(f.text)) {
      const at = w.indexOf('queued(');
      if (at < 0) continue;
      seen++;
      const late = w.slice(at).match(/\b(\w+)\.delete\(/);
      if (late) bad.push(`${f.path}: ${late[1]}.delete runs inside the queued save`);
    }
  }
  assert.ok(seen >= 1, `${seen} timed saves`);
  assert.deepEqual(bad, []);
});

test('a saved field shows the value the server stored, and keeps only text typed after the save', () => {
  const text = readFileSync(join(LIB, 'autosave.js'), 'utf8');
  const ok = /\.saved \|\|= \{\}\)\[field\] = stored[\s\S]{0,300}st\.draft\[field\] === value\) delete st\.draft\[field\]/.test(text);
  assert.ok(ok, 'a field saved through the shared autosave mechanism keeps showing the text as typed, not as stored');
  const drafted = screens().filter((f) => /draft\[field\] = e\.target\.value|\.draft\.\w+ \?\? st\.saved/.test(f.text) && /autosave\(/.test(f.text));
  assert.ok(drafted.length >= 1, `${drafted.length} screens draw a typed draft over a saved value`);
});
