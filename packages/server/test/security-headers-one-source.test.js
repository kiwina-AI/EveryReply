// Framing, content-security, referrer, permissions and transport headers are written in one module.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { headersFor, STORED_FILE_HEADERS } from '../../core/src/headers.js';
import { consoleDocument, CONSOLE_CSP } from '../ui/serve.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const NAMES = /['"`](Content-Security-Policy|X-Frame-Options|Referrer-Policy|Permissions-Policy|Strict-Transport-Security)['"`]\s*[:,]/;

function* sources(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'test' || name === 'vendor' || name === 'build' || name === 'dist' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (/\.(m?js)$/.test(name)) yield p;
  }
}

test('no module but the headers module names a security header', () => {
  const found = [];
  for (const p of sources(root)) {
    if (p.endsWith(join('core', 'src', 'headers.js'))) continue;
    found.push(p);
    const at = readFileSync(p, 'utf8').split('\n').findIndex((line) => NAMES.test(line));
    assert.equal(at, -1, `${p.slice(root.length)}:${at + 1} writes a security header of its own`);
  }
  assert.ok(found.length > 100, 'the sources were not found');
});

test('the console document carries the console headers of the headers module', () => {
  const { headers } = consoleDocument({ https: true });
  assert.equal(headers['Content-Security-Policy'], CONSOLE_CSP);
  const hash = /'sha256-([^']+)'/.exec(CONSOLE_CSP)[1];
  assert.deepEqual(headers, headersFor('console', { https: true, scriptHash: hash }));
});

test('a stored file served back is sandboxed and never sniffed', () => {
  assert.equal(STORED_FILE_HEADERS['X-Content-Type-Options'], 'nosniff');
  assert.match(STORED_FILE_HEADERS['Content-Security-Policy'], /^default-src 'none'; sandbox$/);
});
