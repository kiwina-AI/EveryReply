// The runner's verdict is readable: pass only when every case ran and passed.
// The subjects are the outcome counters a real run's summary prints: every one
// that can stand above zero is refused by the runner or allowed by its header.
// Each refusal is proved on a planted specimen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { ROOT } from './helpers/source.js';

const run = promisify(execFile);
const RUNNER = join(ROOT, 'scripts', 'run-tests.js');
const HEAD = 'import { test } from \'node:test\';\nimport assert from \'node:assert/strict\';\n';

/** The specimens: a case written so that its run carries the outcome named. */
const SPECIMENS = Object.freeze({
  'a case that passes': { code: `${HEAD}test('passes', () => { assert.equal(1, 1); });\n`, verdict: 'pass' },
  'a case that fails': { code: `${HEAD}test('fails', () => { assert.equal(1, 2); });\n`, verdict: 'fail' },
  'a case skipped with no reason': { code: `${HEAD}test('skipped', { skip: true }, () => {});\n`, verdict: 'inconclusive' },
  'a case skipped with a reason': { code: `${HEAD}test('skipped', { skip: 'needs a database' }, () => {});\n`, verdict: 'pass' },
  'a case marked todo that fails': { code: `${HEAD}test('ok', () => {});\ntest('todo', { todo: 'being written' }, () => { assert.equal(1, 2); });\n`, verdict: 'inconclusive' },
  'a case marked todo with no reason': { code: `${HEAD}test('ok', () => {});\ntest('todo', { todo: true }, () => {});\n`, verdict: 'inconclusive' },
});

const EXIT = { pass: 0, fail: 1, 'inconclusive': 2 };

/** Runs the product's own runner over one specimen file. */
async function verdictOf(code) {
  const dir = mkdtempSync(join(tmpdir(), 'er-outcome-'));
  try {
    const file = join(dir, 'specimen.test.js');
    writeFileSync(file, code);
    try {
      // The runner is run as a program of its own: the reporter context of the
      // run that drives this case would change the child's output protocol.
      const env = { ...process.env, ER_PROGRESS_MS: '600000' };
      for (const k of Object.keys(env)) if (k.startsWith('NODE_TEST')) delete env[k];
      const { stdout, stderr } = await run(process.execPath, [RUNNER, file], { cwd: ROOT, env });
      return { status: 0, stdout, stderr };
    } catch (err) {
      return { status: err.code, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('the runner reports pass only on a run whose every case passed', async () => {
  for (const [name, { code, verdict }] of Object.entries(SPECIMENS)) {
    const got = await verdictOf(code);
    assert.equal(got.status, EXIT[verdict], `${name}: ${got.stderr.trim().split('\n').pop()}`);
    if (verdict !== 'pass') assert.doesNotMatch(got.stderr, /tests: pass/, name);
  }
});

test('every outcome the reporter counts is one the runner reads', async () => {
  const sample = await verdictOf(SPECIMENS['a case that passes'].code);
  const counters = [...sample.stdout.matchAll(/^# (\w+) \d+$/gm)].map((m) => m[1]);
  assert.ok(counters.length >= 6, `the summary printed ${counters.length} counters`);
  const OUTCOMES = counters.filter((c) => !['suites', 'duration_ms', 'tests', 'pass'].includes(c));
  assert.ok(OUTCOMES.length >= 3, `${OUTCOMES.join(', ')}`);
  const src = readFileSync(RUNNER, 'utf8');
  const unread = OUTCOMES.filter((c) => !new RegExp(`\\b${c}\\b`, 'i').test(src));
  assert.deepEqual(unread, [], 'an outcome the reporter counts that the runner never reads');
});
