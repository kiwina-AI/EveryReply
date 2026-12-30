// every outbound call in packages/*/src is fetchPublic, or sits in a file on
// the plain-fetch allow-list, or in a file exporting an *_OUTBOUND list naming
// only itself. Code under src/browser runs in a visitor's browser; a call through
// an injected provider fetch is not an outbound call shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceFiles, hits } from './helpers/source.js';
import { PLAIN_FETCH_CALLERS } from '@everyreply/core/src/provider-endpoints.js';
import { OUTBOUND_IMPLEMENTATION } from '../src/fetch-public.js';

const DECLARED = /export const [A-Z_]*OUTBOUND[A-Z_]* = Object\.freeze\(\[([^\]]*)\]\)/g;

/** The files that declare themselves outbound implementations; a declaration naming another file is refused. */
function declaredOutbound(src) {
  const out = [], foreign = [];
  for (const f of src) {
    for (const m of f.text.matchAll(DECLARED)) {
      for (const p of m[1].matchAll(/'([^']+)'/g)) (p[1] === f.path ? out : foreign).push(`${f.path} -> ${p[1]}`);
    }
  }
  return { files: out.map((x) => x.split(' -> ')[1]), foreign };
}

const CALL = /\b(?:fetch|fetchImpl|doFetch|request)\s*\(|\bhttps?\.(?:get|request)\s*\(|\.request\s*\(|\bnew\s+(?:XMLHttpRequest|WebSocket)\b|\bnet\.connect\s*\(|\btls\.connect\s*\(/;

test('the scan sees every outbound call shape', () => {
  for (const specimen of ['await fetch(url)', 'fetchImpl(u)', 'doFetch(x)', 'http.get(u)', 'https.request({})', 'mod.request({', 'net.connect(1)', 'new WebSocket(u)']) {
    assert.ok(CALL.test(specimen), specimen);
  }
  assert.equal(CALL.test('reader.fetchPublic(url)'), false);
});

test('an outbound declaration is found only for its own file', () => {
  const own = { path: 'packages/x/src/a.js', text: "export const A_OUTBOUND = Object.freeze(['packages/x/src/a.js']);" };
  const other = { path: 'packages/x/src/b.js', text: "export const B_OUTBOUND = Object.freeze(['packages/x/src/c.js']);" };
  assert.deepEqual(declaredOutbound([own, other]), { files: ['packages/x/src/a.js'], foreign: ['packages/x/src/b.js -> packages/x/src/c.js'] });
});

test('every outbound read goes through fetchPublic or the provider allow-list', () => {
  const src = sourceFiles();
  assert.ok(src.length > 10, 'no source files');
  const declared = declaredOutbound(src);
  assert.deepEqual(declared.foreign, [], 'an outbound declaration names only its own file');
  assert.ok(OUTBOUND_IMPLEMENTATION.every((p) => declared.files.includes(p)), 'the search finds fetchPublic\'s own declaration');
  const allowed = new Set([...PLAIN_FETCH_CALLERS, ...declared.files]);
  for (const f of allowed) assert.ok(src.some((s) => s.path === f), `allow-listed file exists: ${f}`);
  const comment = (line) => /^\s*(\/\/|\*|\/\*)/.test(line);
  const allow = (f, line) => comment(line) || allowed.has(f.path) || /^packages\/[^/]+\/src\/browser\//.test(f.path);
  assert.deepEqual(hits(src, CALL, allow), []);
});

test('no response body is read whole; every untrusted body goes through the capped reader', () => {
  const BODY = /\.(?:json|text|arrayBuffer|blob)\s*\(\s*\)/;
  assert.ok(BODY.test('await res.json()'));
  const src = sourceFiles();
  const allow = (f) => /^packages\/[^/]+\/src\/browser\//.test(f.path);
  assert.deepEqual(hits(src, BODY, allow), []);
});
