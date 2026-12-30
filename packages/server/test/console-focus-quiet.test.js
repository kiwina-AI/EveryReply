// Focus the console moves by itself never scrolls the page: every such move goes
// through lib/focus.js focusQuietly. The listed places focus a field the operator
// must see (a refused entry, the field being edited), where scrolling to it is the point.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../ui/console/', import.meta.url).pathname;
const SHOWN = {
  'signin.js': 'the password field after the address, on a page with nothing above it',
  'screens/system.js': 'the Server Address field the operator chose to edit',
  'screens/account.js': 'the repeated password the operator must correct',
};

function files(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (n === 'vendor') continue;
    if (statSync(p).isDirectory()) files(p, out); else if (n.endsWith('.js')) out.push(p);
  }
  return out;
}

test('every focus the console moves by itself goes through focusQuietly, or is listed with its reason', () => {
  const found = [];
  for (const f of files(ROOT)) {
    const rel = f.slice(ROOT.length);
    if (rel === 'lib/focus.js') continue;
    const n = (readFileSync(f, 'utf8').match(/\.focus\(/g) ?? []).length;
    if (n) found.push(rel);
  }
  assert.ok(files(ROOT).length > 20, 'the console was not found');
  assert.deepEqual(found.filter((r) => !(r in SHOWN)), [], 'a focus that may scroll the page');
  const focus = readFileSync(join(ROOT, 'lib/focus.js'), 'utf8');
  assert.match(focus, /preventScroll:\s*true/);
});
