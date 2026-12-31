// Every start-up warning in the strings table is printed by some code path, and the
// ceiling switch-off warning is printed exactly when SPEND_LIMIT=0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sourceFiles } from './helpers/source.js';
import { startupWarnings } from '../src/config/warnings.js';
import { readConfig } from '../../core/src/config.js';
import { t } from '../../core/src/strings.js';

test('every cli.startup sentence is used by some source', () => {
  const table = JSON.parse(readFileSync(new URL('../../core/strings.json', import.meta.url), 'utf8'));
  const keys = Object.keys(table).filter((k) => k.startsWith('cli.startup.'));
  assert.ok(keys.length > 3, 'no subjects found');
  const text = sourceFiles().map((f) => f.text).join('\n');
  // The form searched for, proved against a planted specimen: a key named as a quoted string.
  assert.ok("log.warn(t('cli.startup.planted'))".includes(`'${'cli.startup.planted'}'`), 'the search cannot see its own specimen');
  assert.deepEqual(keys.filter((k) => !text.includes(`'${k}'`)), []);
});

test('SPEND_LIMIT=0 warns that no ceiling applies; any other value does not', () => {
  const warns = (env) => startupWarnings(readConfig(env).config, []).map((w) => w.text);
  assert.ok(warns({ SPEND_LIMIT: '0' }).includes(t('cli.startup.spend-limit-off')));
  for (const v of [undefined, '5', '']) assert.ok(!warns(v === undefined ? {} : { SPEND_LIMIT: v }).includes(t('cli.startup.spend-limit-off')), String(v));
});

test('a start that reads private addresses without consent warns, wherever the Try feature is installed', () => {
  const warns = (env) => startupWarnings(readConfig(env).config, []).map((w) => w.text);
  assert.ok(warns({ DEMO_ALLOW_PRIVATE_ADDRESSES: '1' }).includes(t('cli.startup.demo-private-addresses')));
  assert.ok(!warns({}).includes(t('cli.startup.demo-private-addresses')));
});
