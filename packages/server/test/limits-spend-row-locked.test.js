// A spending ceiling set by the server environment is read-only on the Limits screen in every
// part: no control of the spending row can store a console ceiling in its place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SCREEN = readFileSync(new URL('../ui/console/screens/limits.js', import.meta.url), 'utf8');

test('every control of the spending row is disabled by the one rule that covers an environment ceiling', () => {
  const row = SCREEN.slice(SCREEN.indexOf('id="lim-amount"') - 200, SCREEN.indexOf('id="lim-amount-error"'));
  const controls = [...row.matchAll(/<(input|select) id="(lim-[a-z]+)"[^>]*?\?disabled=\$\{([^}]+)\}/gs)];
  assert.deepEqual(controls.map((m) => m[2]).sort(), ['lim-amount', 'lim-currency', 'lim-window']);
  const rule = SCREEN.match(/const spendLocked = ([^;]+);/)?.[1] ?? '';
  assert.match(rule, /spend_source === 'environment'/, 'the rule does not cover an environment ceiling');
  for (const [, , id, expr] of controls) assert.equal(expr.trim(), 'spendLocked', `${id} is disabled by a rule of its own`);
});
