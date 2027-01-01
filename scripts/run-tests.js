// Runs every *.test.js under packages/*/test, found by search. Three outcomes:
// pass, fail, or inconclusive (no test files, zero tests, cancelled or
// skipped-without-reason runs), and only pass exits 0.
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

/** Runs the test files; every 30 s reports how many test results have arrived, so a long run is visibly alive. */
function runFiles(args, env) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, args, { env });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    const done = () => (stdout.match(/^(not )?ok \d+ /gm) ?? []).length;
    const every = Number(process.env.ER_PROGRESS_MS) > 0 ? Number(process.env.ER_PROGRESS_MS) : 30_000;
    const timer = setInterval(() => console.error(`tests: ${done()} results from ${files.length} files, ${Math.round((Date.now() - started) / 1000)} s`), every);
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('close', (status) => { clearInterval(timer); resolve({ stdout, stderr, status }); });
  });
}

function find(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'node_modules' || name.startsWith('.')) continue;
    if (statSync(p).isDirectory()) find(p, out);
    else if (name.endsWith('.test.js')) out.push(p);
  }
  return out;
}

const only = process.argv.slice(2);
const files = only.length ? only : readdirSync('packages').flatMap((pkg) => {
  const dir = join('packages', pkg, 'test');
  try { return statSync(dir).isDirectory() ? find(dir) : []; } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}).sort();

const missing = files.filter((f) => { try { return !statSync(f).isFile(); } catch (err) { if (err.code === 'ENOENT') return true; throw err; } });
if (missing.length) {
  console.error(`tests: inconclusive (missing test files: ${missing.join(', ')})`);
  process.exit(2);
}
const empty = files.filter((f) => !/(\b(test|it|describe)|\w+Test)\s*\(/.test(readFileSync(f, 'utf8')));
if (empty.length) {
  console.error(`tests: inconclusive (test files with no tests: ${empty.join(', ')})`);
  process.exit(2);
}
if (files.length === 0) {
  console.error('tests: inconclusive (no test files found)');
  process.exit(2);
}

const seed = /^-?\d{1,10}$/.test(process.env.FC_SEED ?? '') ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
console.error(`tests: property seed ${seed} (FC_SEED=${seed} repeats this run)`);
const setup = join('packages', 'core', 'test', 'helpers', 'fc-seed.js');
const run = await runFiles(['--import', './' + setup, '--test', '--test-reporter=tap', ...files], { ...process.env, FC_SEED: String(seed) });
process.stdout.write(run.stdout);
process.stderr.write(run.stderr);
const count = (name) => Number((run.stdout.match(new RegExp(`^# ${name} (\\d+)$`, 'm')) ?? [])[1] ?? NaN);
const tests = count('tests'), pass = count('pass'), fail = count('fail'), cancelled = count('cancelled');
// A skip must say why; a bare one is a run whose outcome nobody can read.
const bareSkips = (run.stdout.match(/^\s*ok \d+ - .*# SKIP\s*$/gm) ?? []).map((l) => l.trim());
// A case marked todo must say why, and must not be hiding a failure: the todo count is never read as a pass of either.
const todoLines = (run.stdout.match(/^\s*(?:not )?ok \d+ - .*# TODO.*$/gm) ?? []).map((l) => l.trim());
const badTodos = todoLines.filter((l) => l.startsWith('not ok') || /# TODO\s*$/.test(l));
// The exit code is set, never forced: a forced exit cuts off TAP still queued for a pipe,
// which is where a failure's detail would be.
if (!Number.isFinite(tests) || tests === 0) { console.error('tests: inconclusive (zero tests ran)'); process.exitCode = 2; }
else if (fail > 0 || run.status !== 0) { console.error(`tests: fail (${fail} failed)`); process.exitCode = 1; }
else if (cancelled > 0) { console.error(`tests: inconclusive (${cancelled} cancelled)`); process.exitCode = 2; }
else if (badTodos.length > 0) { console.error(`tests: inconclusive (todo failing or without a reason: ${badTodos.join('; ')})`); process.exitCode = 2; }
else if (bareSkips.length > 0) { console.error(`tests: inconclusive (skipped without a reason: ${bareSkips.join('; ')})`); process.exitCode = 2; }
else console.error(`tests: pass (${pass} of ${tests}, ${files.length} files)`);
