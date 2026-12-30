// The database service applies DB_PASSWORD to a data directory that another
// user owns (a volume moved between hosts, a restore): the image's own step
// that gives the directory to postgres runs before the server is first
// started, in every compose file the repository ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const ROOT = new URL('../../../', import.meta.url);

test('every shipped compose file gives the data directory to postgres before the password is applied', () => {
  const files = readdirSync(ROOT).filter((n) => /^docker-compose.*\.ya?ml$/.test(n));
  assert.ok(files.length >= 2, `${files.join(', ')}`);
  for (const f of files) {
    const text = readFileSync(new URL(f, ROOT), 'utf8');
    if (!/ALTER ROLE/.test(text)) continue;
    const own = text.indexOf('docker_create_db_directories');
    const start = text.search(/pg_ctl[^\n]*\bstart\b/);
    assert.ok(own > 0 && start > own, `${f}: the server is started before the data directory is given to postgres`);
  }
});
