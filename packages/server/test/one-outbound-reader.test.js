// One outbound reader per server. The reader built with the stored
// address classification (and any boot-installed transport layer) is the only
// one, and the Preview reads through it: a site added at a loopback address and
// classified private is previewed like any other site of its owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sourceFiles } from './helpers/source.js';
import { startServer } from '../src/server.js';
import { signToken, newSession } from '../src/auth/session.js';
import { addAdmin, SHOP_HTML, ticketIn } from './helpers/preview-app.js';

test('createFetchPublic is called in exactly one place in the source', () => {
  const CALL = /\bcreateFetchPublic\s*\(/g;
  const calls = [];
  for (const f of sourceFiles()) {
    for (const line of f.text.split('\n')) if (new RegExp(CALL.source).test(line) && !/^\s*export function createFetchPublic\(/.test(line)) calls.push(`${f.path}: ${line.trim()}`);
  }
  assert.ok([...'x = createFetchPublic({})'.matchAll(CALL)].length === 1, 'the scan cannot see its specimen');
  assert.equal(calls.length, 1, calls.join('\n'));
  assert.match(calls[0], /^packages\/server\/src\/sites\/index\.js: /);
});

test('the Preview shows a site added at a loopback address and classified private', async () => {
  const site = http.createServer((req, res) => {
    if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(SHOP_HTML); }
    else { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', () => r(undefined)));
  const siteUrl = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (site.address()).port}/`;
  const dir = await mkdtemp(join(tmpdir(), 'er-one-reader-'));
  let tenant = null, admin = null;
  const s = await startServer({ NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'silent', JSON_STORE_PATH: join(dir, 's.json'), UPLOAD_DIR: join(dir, 'u') }, {
    stderr: () => {},
    beforeContext: async (store) => {
      tenant = (await store.createTenant({ name: 'Example Shop', site_url: siteUrl })).row;
      admin = await addAdmin(store);
    },
  });
  try {
    assert.equal(JSON.parse((await s.ctx.store.getSettings()).site_address_kinds)['127.0.0.1'], 'private');
    const cookie = 'er_session=' + signToken(s.ctx.keys.session, newSession(admin.id, 1, Math.floor(Date.now() / 1000)));
    const base = `http://127.0.0.1:${s.port}`;
    const shell = await (await fetch(`${base}/demo/${tenant.id}`, { headers: { cookie } })).text();
    const page = await fetch(`${base}/demo/${tenant.id}/site?t=${encodeURIComponent(ticketIn(shell))}`);
    const body = await page.text();
    assert.equal(page.status, 200);
    assert.doesNotMatch(body, /not a public address/);
    assert.match(body, /Handmade ceramics/);
  } finally {
    await s.close();
    await new Promise((r) => site.close(() => r(undefined)));
    await rm(dir, { recursive: true, force: true });
  }
});
