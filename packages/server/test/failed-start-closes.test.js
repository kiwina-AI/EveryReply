// A start that fails part-way leaves nothing of itself behind: no listener, no
// socket, no job and no store connection. The installation can be started again
// at once, and the data file is not held by a server that never came up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { execFile } from 'node:child_process';
import { startServer } from '../../../packages/server/src/server.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const quiet = { warn() {}, info() {}, error() {}, debug() {} };

/**
 * Start an installation in a process of its own and report how it ended: a start
 * that leaves a listener, a socket or a store open never lets its process end.
 * @param {Record<string,string>} env
 */
function startInOwnProcess(env) {
  const script = `
    const { startServer } = await import(${JSON.stringify(new URL('../../../packages/server/src/server.js', import.meta.url).href)});
    try {
      const s = await startServer(process.env, { stderr: () => {}, logStream: { write: () => {} } });
      await s.close();
      process.exitCode = 0;
    } catch { process.exitCode = 7; }`;
  return new Promise((done) => {
    const child = execFile(process.execPath, ['--input-type=module', '-e', script],
      { env: { ...process.env, ...env }, timeout: 8000, killSignal: 'SIGKILL' },
      (err) => done({ code: child.exitCode, ended: !(err && err.killed) }));
  });
}

/** An installation in a folder of its own, started with the settings given. */
async function start(env) {
  const dir = await mkdtemp(join(tmpdir(), 'er-start-'));
  const processEnv = { NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'silent', JSON_STORE_PATH: join(dir, 'store.json'), UPLOAD_DIR: join(dir, 'uploads'), ...env(dir) };
  return { dir, run: () => startServer(processEnv, { logger: quiet, stderr: () => {}, logStream: { write: () => {} } }) };
}

test('a start that cannot write the port file ends its process', async () => {
  const s = await start((dir) => ({ PORT_FILE: join(dir, 'no-such-folder', 'port') }));
  try {
    const out = await startInOwnProcess({ NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'silent',
      JSON_STORE_PATH: join(s.dir, 'store.json'), UPLOAD_DIR: join(s.dir, 'uploads'), PORT_FILE: join(s.dir, 'no-such-folder', 'port') });
    assert.equal(out.ended, true, 'the process of a failed start never ended: a listener, a socket or the store was left open');
    assert.equal(out.code, 7, 'the start fails when the port file cannot be written');
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});

test('a start that cannot bind its port ends its process', async () => {
  const taken = createServer();
  await new Promise((ok) => taken.listen(0, '0.0.0.0', () => ok(undefined)));
  const port = /** @type {any} */ (taken.address()).port;
  const s = await start(() => ({}));
  try {
    const out = await startInOwnProcess({ NODE_TEST_CONTEXT: '1', PORT: String(port), LOG_LEVEL: 'silent',
      JSON_STORE_PATH: join(s.dir, 'store.json'), UPLOAD_DIR: join(s.dir, 'uploads') });
    assert.equal(out.ended, true, 'the process of a start whose port is taken never ended');
    assert.equal(out.code, 7, 'the start fails when its port is taken');
  } finally {
    await new Promise((ok) => taken.close(() => ok(undefined)));
    await rm(s.dir, { recursive: true, force: true });
  }
});

test('an installation starts again after a start that failed', async () => {
  const s = await start((dir) => ({ PORT_FILE: join(dir, 'no-such-folder', 'port') }));
  try {
    await assert.rejects(s.run(), 'a start that cannot write the port file fails');
    const again = await startServer({ NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'silent', JSON_STORE_PATH: join(s.dir, 'store.json'), UPLOAD_DIR: join(s.dir, 'uploads') },
      { logger: quiet, stderr: () => {}, logStream: { write: () => {} } });
    assert.ok(again.port > 0, 'the installation does not start after a start that failed');
    await again.close();
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});

test('every start closes what it opened when it fails', () => {
  const text = readFileSync(join(ROOT, 'packages/server/src/server.js'), 'utf8');
  const starter = text.slice(text.indexOf('export async function startServer'));
  assert.match(starter, /catch \(err\)/, 'the start does not catch its own failure');
  const handler = starter.slice(starter.indexOf('catch (err)'));
  for (const name of ['wired', 'adminSocket', 'app', 'store']) {
    assert.ok(handler.includes(name), `a start that fails does not close ${name}`);
  }
});
