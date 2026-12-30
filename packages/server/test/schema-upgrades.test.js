// Every column the database's shape declares can be added to an installation
// made before that column existed: a table that has ever gained a column must
// gain every one of its columns the same way, so an upgrade in place never
// meets a statement naming a column the table does not have.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SCHEMA = readFileSync(join(ROOT, 'db/schema.sql'), 'utf8');

/** Each table of the shape, with the columns its creation declares. */
function createdTables() {
  const out = new Map();
  for (const m of SCHEMA.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\n\);/g)) {
    const columns = m[2].split('\n').map((l) => l.trim())
      .filter((l) => l && !/^(PRIMARY KEY|UNIQUE|FOREIGN KEY|CONSTRAINT|CHECK)\b/i.test(l))
      .map((l) => ({ name: l.split(/\s+/)[0], line: l }));
    out.set(m[1], columns);
  }
  return out;
}

/** Each table, with the columns an upgrade in place adds. */
function addedColumns() {
  const out = new Map();
  for (const m of SCHEMA.matchAll(/ALTER TABLE (\w+) ADD COLUMN IF NOT EXISTS (\w+)/g)) {
    if (!out.has(m[1])) out.set(m[1], new Set());
    out.get(m[1]).add(m[2]);
  }
  return out;
}

/** Each column an index of the shape is built on. */
function indexedColumns() {
  const out = [];
  for (const m of SCHEMA.matchAll(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS \w+ ON (\w+) \(([^)]*)\)/g)) {
    for (const part of m[2].split(',')) {
      const name = part.trim().split(/\s+/)[0].replace(/^\(+|\)+$/g, '');
      if (/^\w+$/.test(name)) out.push({ table: m[1], column: name });
    }
  }
  return out;
}

test('every column an upgrade in place can add is one it does add', () => {
  const created = createdTables();
  const added = addedColumns();
  assert.ok(created.size >= 5, `${created.size} tables in the shape`);
  assert.ok(added.size >= 3, `${added.size} tables gained a column`);
  const missing = [];
  let addable = 0;
  for (const [table, columns] of created) {
    if (!added.has(table)) continue; // a table never altered is read as it was created
    for (const c of columns) {
      // A column an upgrade can add: one with a value of its own for every row
      // already there. A column with no default could never be added to a table
      // holding rows, so it is part of the table from the first day.
      if (!/NOT NULL\s+DEFAULT/i.test(c.line) || /PRIMARY KEY/i.test(c.line)) continue;
      addable++;
      if (!added.get(table).has(c.name)) missing.push(`${table}.${c.name}`);
    }
  }
  assert.ok(addable >= 1, `${addable} columns an upgrade can add`);
  assert.deepEqual(missing.sort(), [], 'a column an upgrade in place can add is not added, and an older installation does not have it');
});

test('every column an index is built on is a column the shape declares', () => {
  const created = createdTables();
  const indexed = indexedColumns();
  assert.ok(indexed.length >= 5, `${indexed.length} indexed columns`);
  const unknown = indexed.filter(({ table, column }) => {
    const columns = created.get(table);
    return columns && !columns.some((c) => c.name === column);
  }).map(({ table, column }) => `${table}.${column}`);
  assert.deepEqual(unknown.sort(), [], 'an index is built on a column the shape does not declare');
});

test('the log of the demonstration can gain the column its index is built on', () => {
  const added = addedColumns().get('try_log') ?? new Set();
  const indexed = indexedColumns().filter((i) => i.table === 'try_log');
  assert.ok(indexed.length >= 1, 'the log of the demonstration carries no index');
  for (const { column } of indexed) {
    assert.ok(added.has(column), `an older installation cannot gain try_log.${column}, which its index is built on`);
  }
});
