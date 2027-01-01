// Every link leaving the server is built on one origin rule: the Server Address in force, else the
// request's own scheme and Host, and none at all when the Host names no host ("http:///widget.js").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { outboundOrigin } from '../src/http/outbound-origin.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

function* sources(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (name.endsWith('.js')) yield p;
  }
}

test('no module but the one rule builds an origin from the request scheme and Host', () => {
  const found = [];
  let seen = 0;
  for (const p of sources(SRC)) {
    seen++;
    if (p.endsWith(join('http', 'outbound-origin.js'))) continue;
    if (/`\$\{requestProtocol\(req\)\}:\/\//.test(readFileSync(p, 'utf8'))) found.push(p.slice(SRC.length));
  }
  assert.ok(seen > 50, 'the server sources were not found');
  assert.deepEqual(found, []);
});

test('the origin is the Server Address, else a readable request host, else null', () => {
  const req = (host, protocol = 'http') => ({ protocol, headers: { host } });
  assert.equal(outboundOrigin({ publicOrigin: () => 'https://er.kiwina.ai' }, req('evil.example')), 'https://er.kiwina.ai');
  assert.equal(outboundOrigin({ publicOrigin: () => null }, req('chat.bakery.example:8443', 'https')), 'https://chat.bakery.example:8443');
  assert.equal(outboundOrigin({ publicOrigin: () => null }, req('')), null);
  assert.equal(outboundOrigin({ publicOrigin: () => null }, req(undefined)), null);
  fc.assert(fc.property(fc.string(), (host) => {
    const o = outboundOrigin({ publicOrigin: () => null }, req(host));
    return o === null || (/^http:\/\/[^/]+$/.test(o) && new URL(o).host !== '');
  }), { numRuns: 500 });
});
