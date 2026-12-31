// No test creates a database extension outside the schema lock: every
// creation goes through helpers/pg-extension.js, which takes the lock the
// migration takes, and two test files never race on the extension catalogue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

test('every extension a test creates is created under the schema lock', () => {
  const root = new URL('../../../', import.meta.url).pathname;
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(m?js)$/.test(e.name) && /\/test\//.test(p)) files.push(p);
    }
  };
  for (const d of ['packages', 'scripts', 'demo']) if (existsSync(join(root, d))) walk(join(root, d));
  const bad = files.filter((f) => !f.endsWith('helpers/pg-extension.js') && !f.endsWith('pg-extension-lock.test.js')
    && /query\([^)]*CREATE EXTENSION/i.test(readFileSync(f, 'utf8')));
  assert.ok(files.length > 100, `${files.length} test files found`);
  assert.deepEqual(bad, []);
});
