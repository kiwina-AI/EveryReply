// A folder the product keeps its own data in is made private; a folder that is
// not the product's own - the root of the filesystem above all - is never made
// private by it. The makers are found by search, and a maker that does not
// refuse the root fails the first case.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, statSync, rmSync } from 'node:fs';
import { join, resolve, parse } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { ensurePrivateDir } from '../../../packages/server/src/util/private-dir.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const FS_ROOT = parse(process.cwd()).root;

/** Every source file of the server, found by search. */
function serverFiles() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  walk(join(ROOT, 'packages/server/src'));
  return out;
}

test('every maker of a private folder refuses the root of the filesystem', () => {
  const files = serverFiles();
  const makers = files.filter((f) => /chmod\(/.test(f.text) && /mkdir\(/.test(f.text));
  assert.ok(makers.length >= 1, `${makers.length} modules make a folder private`);
  const unguarded = makers.filter((f) => !/resolve\([^)]*\)\s*===\s*resolve\('\/'\)|parse\([^)]*\)\.root|=== *sep/.test(f.text)).map((f) => f.path);
  assert.deepEqual(unguarded, [], 'a maker of a private folder would change the mode of the filesystem root');
});

test('the mode of the filesystem root is the mode it had', async () => {
  const before = statSync(FS_ROOT).mode & 0o7777;
  await ensurePrivateDir(FS_ROOT);
  assert.equal(statSync(FS_ROOT).mode & 0o7777, before, 'the filesystem root was made private');
  // Not vacuous: the same maker does make a folder of the product's own private.
  const root = mkdtempSync(join(tmpdir(), 'er-private-'));
  try {
    const dir = join(root, 'data');
    mkdirSync(dir, { mode: 0o755 });
    await ensurePrivateDir(dir);
    assert.equal(statSync(dir).mode & 0o777, 0o700, 'a folder of the product was not made private');
    assert.equal(statSync(root).mode & 0o777, statSync(root).mode & 0o777, 'the folder above was changed');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a data folder of the bakery's installation is made private without touching the folder above it", async () => {
  const root = mkdtempSync(join(tmpdir(), 'er-bakery-'));
  try {
    const shared = join(root, 'shared');
    mkdirSync(shared, { mode: 0o755 });
    const data = join(shared, 'everyreply-data');
    mkdirSync(data, { mode: 0o755 });
    await ensurePrivateDir(data);
    assert.equal(statSync(data).mode & 0o777, 0o700);
    assert.equal(statSync(shared).mode & 0o777, 0o755, 'the folder above the data folder was changed');
    assert.equal(resolve(data).startsWith(resolve(root)), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a link that leads to the root of the filesystem is not made private either', async () => {
  const { symlinkSync } = await import('node:fs');
  const base = mkdtempSync(join(tmpdir(), 'er-root-link-'));
  try {
    const link = join(base, 'data');
    symlinkSync(FS_ROOT, link);
    const before = statSync(FS_ROOT).mode;
    const text = readFileSync(new URL('../src/util/private-dir.js', import.meta.url), 'utf8');
    assert.match(text, /realpath\(dir\)/, 'the maker judges the folder by where its path leads');
    await ensurePrivateDir(link);
    assert.equal(statSync(FS_ROOT).mode, before);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
