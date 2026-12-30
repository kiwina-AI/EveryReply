// A program started through a symlink, a relative path or a path with a space
// still runs; one shared check decides it everywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, symlinkSync, readdirSync, readFileSync, statSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const CHECK = pathToFileURL(join(REPO, 'packages/core/src/run-as-main.js')).href;

test('a program is recognised however it was started', () => {
  const dir = mkdtempSync(join(tmpdir(), 'er main '));
  try {
    const real = join(dir, 'real prog.js');
    writeFileSync(real, `import { isMain } from ${JSON.stringify(CHECK)};\nif (isMain(import.meta.url)) console.log('ran');\n`);
    symlinkSync(real, join(dir, 'link.js'));
    for (const start of [real, join(dir, 'link.js'), relative(process.cwd(), real)]) {
      assert.equal(execFileSync(process.execPath, [start], { encoding: 'utf8' }).trim(), 'ran', start);
    }
    const importer = join(dir, 'importer.js');
    writeFileSync(importer, `await import(${JSON.stringify(pathToFileURL(real).href)});\n`);
    assert.equal(execFileSync(process.execPath, [importer], { encoding: 'utf8' }).trim(), '', 'an imported module is not the program');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('no other module compares the started path itself', () => {
  const list = (d) => { try { return readdirSync(d); } catch (err) { if (err.code === 'ENOENT') return []; throw err; } };
  const walk = (d) => list(d).flatMap((n) => {
    if (n === 'node_modules' || n.startsWith('.') || n === 'test') return [];
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : [];
  });
  const found = [...walk(join(REPO, 'packages')), ...walk(join(REPO, 'scripts'))]
    .filter((f) => !f.endsWith('run-as-main.js') && /process\.argv\[1\]/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(found.map((f) => relative(REPO, f)), []);
});
