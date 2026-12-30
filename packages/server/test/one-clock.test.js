// The server has one clock. A request that issues a session, validates a setup
// credential or reports how long a session has left reads the time through that
// one clock, so every time the server writes and reads agrees with every other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { nowMs, nowS } from '../../../packages/server/src/util/clock.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/**
 * Modules that read the wall clock for something no request reads or writes, with the reason.
 * A measurement of how long work took, and a start-up line's own timestamp, are not a request's time.
 */
const NOT_A_REQUEST_TIME = new Map([
  ['packages/server/src/util/clock.js', 'the one clock itself'],
  ['packages/server/src/browser/preview-shell.js', 'a script the preview runs in the page, where there is no server context'],
]);

/** Every source file of the server, by its path from the repository root. */
function serverModules() {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  walk(join(ROOT, 'packages/server/src'));
  return out;
}

test('the one clock answers the injected clock when there is one, and the wall clock otherwise', () => {
  const fixed = 1764979200000;
  assert.equal(nowMs({ now: () => fixed }), fixed, 'the one clock ignored an injected clock');
  assert.equal(nowS({ now: () => fixed + 900 }), Math.floor((fixed + 900) / 1000), 'the one clock does not give whole seconds');
  const wall = nowMs();
  assert.ok(Math.abs(wall - Date.now()) < 1000, 'with no injected clock the one clock gives the wall clock');
  assert.equal(nowMs({ now: 'half past three' }), Math.floor(nowMs({ now: 'half past three' })), 'a clock that is not callable is not read');
});

test('no module of the server reads the wall clock where a request reads or writes a time', () => {
  const bad = [];
  for (const m of serverModules()) {
    if (NOT_A_REQUEST_TIME.has(m.path)) continue;
    for (const [i, line] of m.text.split('\n').entries()) {
      // A clock taken as a parameter and wired from the context is the one clock; a
      // reading made where the time is used is a second clock.
      if (/Date\.now\s*\(\s*\)/.test(line)) bad.push(`${m.path}:${i + 1}: ${line.trim().slice(0, 80)}`);
    }
  }
  assert.deepEqual(bad, [], 'the wall clock is read outside the one clock of the server');
});

test('every module that reads a time at all goes through the one clock', () => {
  const readers = serverModules().filter((m) => !NOT_A_REQUEST_TIME.has(m.path) && /\bnow\b/.test(m.text) && /(exp|ttl|TTL|epoch|age|expires|remaining)/i.test(m.text));
  assert.ok(readers.length >= 5, `the server has modules that read a time (${readers.length} found)`);
  const strays = readers.filter((m) => /Date\.now\s*\(\s*\)/.test(m.text)).map((m) => m.path);
  assert.deepEqual(strays, [], 'a module that works with times keeps its own reading of the wall clock');
});
