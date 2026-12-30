// Every setting name the AI provider readout can list has its phrase in the
// strings table, except the names whose wording is not yet given;
// those are shown by their own setting name and never stop the screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PRIMARY_NAMES, BACKUP_NAMES } from '../src/services/llm-view.js';

const AWAITING_WORDS = [];

test('every listed setting name has a phrase, or awaits its words and is shown by its name', () => {
  const table = JSON.parse(readFileSync(new URL('../../core/strings.json', import.meta.url), 'utf8'));
  const names = [...new Set([...Object.values(PRIMARY_NAMES), ...Object.values(BACKUP_NAMES)])];
  assert.ok(names.length >= 9, 'name tables not found');
  const missing = names.filter((n) => !(('console.setting-name.' + n.toLowerCase().replace(/_/g, '-')) in table)).sort();
  assert.deepEqual(missing, AWAITING_WORDS);
  const src = readFileSync(new URL('../ui/console/lib/setting-name.js', import.meta.url), 'utf8');
  assert.match(src, /hasString\(key\) \? t\(key\) : String\(name\)/, 'a name without a phrase never throws');
});

test('the gap lines read the table words: "Missing model name" and "Missing backup model"', async () => {
  const { stringsOf } = await import('../../core/src/strings-table.js');
  const { t } = stringsOf(JSON.parse(readFileSync(new URL('../../core/strings.json', import.meta.url), 'utf8')));
  const name = (n) => t('console.setting-name.' + n.toLowerCase().replace(/_/g, '-'));
  assert.equal(t('console.provider.primary.error.missing', { settings: name(PRIMARY_NAMES.model) }), 'Missing model name');
  assert.equal(t('console.provider.backup.help.incomplete', { settings: name(BACKUP_NAMES.model) }), 'Missing backup model');
});
