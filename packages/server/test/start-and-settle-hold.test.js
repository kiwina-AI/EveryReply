// A failed start closes its store; a last link pass keeps labels apart; model names alone escape redaction.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import fc from 'fast-check';
import { startServer } from '../src/server.js';
import { settle } from '../../core/src/answer-linkcheck.js';
import { withoutKeys } from '../../core/src/text.js';

test('a start that fails after the store is open closes the store', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'er-start-fails-'));
  let closed = 0;
  const broken = [{ name: 'broken', mod: { routes: () => { throw new Error('route module fault'); } } }];
  try {
    await assert.rejects(startServer({ NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'silent', JSON_STORE_PATH: join(dir, 'store.json'), UPLOAD_DIR: join(dir, 'uploads') }, {
      stderr: () => {}, logStream: new Writable({ write(_c, _e, cb) { cb(); } }), logger: { warn() {}, info() {}, error() {} },
      routeModules: broken,
      beforeContext: async (store) => { const close = store.close.bind(store); store.close = async () => { closed += 1; return close(); }; },
    }), /route module fault/);
    assert.equal(closed, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the last link pass never fuses a label with its address', () => {
  fc.assert(fc.property(fc.stringMatching(/^[A-Za-z][A-Za-z ]{0,20}[A-Za-z]$/), fc.webUrl({ validSchemes: ['https'] }), (label, url) => {
    const out = settle(`See [${label}](${url}) now.`, new Set([url]), new Map(), { left: 64 }).text;
    return out.includes(label) && !out.includes(label + url) && !/[[\]()]/.test(out.replace(url, ''));
  }), { numRuns: 200 });
});

test('a hyphenated run escapes redaction only as a model name', () => {
  for (const m of ['claude-sonnet-4-5-20250929', 'gpt-4o-mini-2024-07-18', 'meta-llama-3.1-405b-instruct-turbo']) assert.equal(withoutKeys(m), m);
  for (const k of ['service-secret-west-2409ab-x', 'abcdefabcdefabcdef1234-ab-cd', 'prod-password-west-2-1234']) assert.equal(withoutKeys(k), '[redacted]', k);
});

test('no regular expression with the g flag is reused through test() or exec() from a const', async () => {
  const roots = ['packages/core/src', 'packages/server/src', 'packages/server/ui', 'packages/widget/src', 'packages/server/test', 'packages/core/test', 'scripts'];
  const base = new URL('../../../', import.meta.url).pathname;
  const files = [];
  const walk = async (d) => { for (const e of await readdir(join(base, d), { withFileTypes: true }).catch(() => [])) {
    if (e.name === 'node_modules') continue;
    if (e.isDirectory()) await walk(join(d, e.name)); else if (e.name.endsWith('.js')) files.push(join(d, e.name));
  } };
  for (const r of roots) await walk(r);
  assert.ok(files.length > 300, 'the search found the sources');
  const found = [];
  for (const f of files) {
    if (f.endsWith('pattern-not-reused.test.js')) continue; // its specimens show the fault on purpose
    const text = await readFile(join(base, f), 'utf8');
    for (const m of text.matchAll(/const ([A-Za-z_$][\w$]*) = \/(?:[^/\\\n]|\\.)+\/[a-z]*g[a-z]*;/g)) {
      if (new RegExp(`\\b${m[1].replace('$', '\\$')}\\.(?:test|exec)\\(`).test(text)) found.push(`${f}: ${m[1]}`);
    }
  }
  assert.deepEqual(found, []);
});

test('the private-folder maker leaves a folder found inside a system folder as it is', () => {
  const text = readFileSync(new URL('../src/util/private-dir.js', import.meta.url), 'utf8');
  assert.match(text, /made === undefined && trees\.some\(\(t\) => within\(real, t\)\)\) return;/);
});
