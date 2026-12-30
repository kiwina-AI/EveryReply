import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { mkdtemp, readFile, writeFile, symlink, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnvText, withValues, encodeValue, applyEnvFile } from '../src/config/env-file.js';
import { writeAtomic } from '../src/util/atomic-write.js';

test('every value that can be written reads back byte-identical (property)', () => {
  fc.assert(fc.property(fc.string({ maxLength: 200 }), (v) => {
    const text = withValues('', { NAME_A: v });
    if (text === null) {
      assert.ok(/[\r\n]/.test(v) || (v.includes("'") && v.includes('"') && v.includes('`')) || (v.includes("'") && v.includes('`') && v.includes('\\n')));
      return;
    }
    assert.equal(parseEnvText(text).get('NAME_A'), v);
  }), { numRuns: 2000 });
});

test('every existing line for a name is replaced, export lines included', () => {
  const text = 'A=1\nexport LLM_MODEL=old\n# c\nLLM_MODEL=older\n';
  const out = withValues(text, { LLM_MODEL: 'new' });
  assert.equal(parseEnvText(out).get('LLM_MODEL'), 'new');
  assert.equal(out.match(/LLM_MODEL/g).length, 1);
  assert.equal(parseEnvText(out).get('A'), '1');
});

test('an empty commented placeholder is replaced; otherwise the line is appended', () => {
  assert.equal(withValues('# LLM_MODEL=\nB=2', { LLM_MODEL: 'm' }), 'LLM_MODEL=m\nB=2\n');
  assert.equal(withValues('B=2', { C: 'x' }), 'B=2\nC=x\n');
});

test('a value containing backslash-n is never written in double quotes', () => {
  const enc = encodeValue('a\\nb c');
  assert.ok(enc && !enc.startsWith('"'));
  assert.equal(parseEnvText(`X=${enc}`).get('X'), 'a\\nb c');
});

test('the settings file can never change deployment-owned names or prototype names', () => {
  const env = applyEnvFile({ PORT: '8080' }, parseEnvText('PORT=1\nDATABASE_URL=x\n__proto__=y\nLLM_MODEL=m'));
  assert.equal(env.PORT, '8080');
  assert.equal(env.DATABASE_URL, undefined);
  assert.equal(Object.getPrototypeOf(env), Object.prototype);
  assert.equal(env.LLM_MODEL, 'm');
});

test('writeAtomic keeps the mode, writes through a symbolic link and creates new files 0600', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'er-atomic-'));
  try {
    const real = join(dir, 'real.env');
    await writeFile(real, 'A=1\n', { mode: 0o640 });
    const link = join(dir, 'link.env');
    await symlink(real, link);
    await writeAtomic(link, 'A=2\n');
    assert.equal(await readFile(real, 'utf8'), 'A=2\n');
    assert.equal((await stat(real)).mode & 0o777, 0o640);
    const fresh = join(dir, 'new.env');
    await writeAtomic(fresh, 'B=1\n');
    assert.equal((await stat(fresh)).mode & 0o777, 0o600);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a settings file in a folder this user cannot write is still written, in place, when the file itself is writable', { skip: process.getuid?.() === 0 ? 'root writes any folder' : false }, async () => {
  const { mkdtemp, writeFile, readFile, chmod, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { writeAtomic } = await import('../src/util/atomic-write.js');
  const dir = await mkdtemp(join(tmpdir(), 'er-ro-dir-'));
  const file = join(dir, '.env');
  try {
    await writeFile(file, 'LLM_MODEL=old\n', { mode: 0o600 });
    await chmod(dir, 0o555);
    await writeAtomic(file, 'LLM_MODEL=new\n', { mode: 0o600, refuseReadOnly: true });
    assert.equal(await readFile(file, 'utf8'), 'LLM_MODEL=new\n');
  } finally {
    await chmod(dir, 0o755);
    await rm(dir, { recursive: true, force: true });
  }
});

test('saves of different names to one settings file at once all land', async () => {
  const { mkdtemp, writeFile, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { writeSettingsFile } = await import('../src/config/settings-file.js');
  const dir = await mkdtemp(join(tmpdir(), 'er-settings-'));
  const file = join(dir, '.env');
  try {
    await writeFile(file, '', { mode: 0o600 });
    const names = Array.from({ length: 20 }, (_, i) => `SETTING_${i}`);
    const results = await Promise.all(names.map((n, i) => writeSettingsFile(file, { [n]: `v${i}` })));
    assert.ok(results.every((r) => r.ok), JSON.stringify(results));
    const text = await readFile(file, 'utf8');
    for (const [i, n] of names.entries()) assert.match(text, new RegExp(`^${n}=v${i}$`, 'm'), `${n} was lost`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the settings file can never set a name that is not an operator setting: the test runner flag comes from the process alone', () => {
  const env = applyEnvFile({ PORT: '8080' }, parseEnvText('NODE_TEST_CONTEXT=1\nLLM_MODEL=m'));
  assert.equal(env.NODE_TEST_CONTEXT, undefined, 'the settings file put the installation under test');
  assert.equal(env.LLM_MODEL, 'm');
  const run = applyEnvFile({ NODE_TEST_CONTEXT: 'child' }, parseEnvText('NODE_TEST_CONTEXT='));
  assert.equal(run.NODE_TEST_CONTEXT, 'child');
});
