// Whichever line of the log a request's address is written to - the request
// line, a refusal for asking too often, or any other - it passes through the one
// filter, because the logger itself filters the path field for every writer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { createContext } from '../../../packages/server/src/server.js';
import { buildApp } from '../../../packages/server/src/http/app.js';
import { LOG_SERIALIZERS } from '../../../packages/server/src/http/log-scrub.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** A key of the bakery's provider account, typed into an address. */
const KEY = ['sk', 'ant', 'api03', 'ZmFrZS1iYWtl' + 'cnkta2V5LTAwMTEyMjMz'].join('-');
const SITE_ID = '3f2a9c1e-1111-4000-8000-0000000000ba';

/** An installation whose every log line is kept, with a rate limit of one request. */
async function installation(env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'er-logall-'));
  const lines = [];
  const stream = new Writable({ write(chunk, _e, cb) { lines.push(String(chunk)); cb(); } });
  const ctx = await createContext({ NODE_TEST_CONTEXT: '1', PORT: '0', JSON_STORE_PATH: join(dir, 'store.json'), ...env }, { stderr: () => {} });
  // The logger is configured as the server configures it, with its credential filter.
  const app = await buildApp(ctx, { routeModules: [], logger: { level: 'info', serializers: LOG_SERIALIZERS, stream } });
  return { app, ctx, lines, log: () => lines.join('\n'),
    close: async () => { await app.close(); await ctx.store.close(); await rm(dir, { recursive: true, force: true }); } };
}

test('the logger filters the path field whoever writes it', () => {
  assert.equal(typeof LOG_SERIALIZERS.path, 'function', 'the logger does not filter the path field at all');
  assert.ok(!LOG_SERIALIZERS.path(`/api/tenants/${KEY}/settings`).includes(KEY), 'the logger leaves a credential in a path it is given');
  assert.ok(LOG_SERIALIZERS.path(`/api/tenants/${SITE_ID}/settings`).includes(SITE_ID), "the logger takes a site's row id out of a path");
});

test('a refusal for asking too often holds no credential from the address', async () => {
  const i = await installation({ RATE_LIMIT_ASK: '1', RATE_LIMIT_LOGIN: '1', RATE_LIMIT_WIDGET: '1' });
  try {
    // The question bucket counts the address of a site: the key is typed where the site's id belongs.
    for (let n = 0; n < 4; n++) await i.app.inject({ method: 'POST', url: `/api/tenants/${KEY}/ask`, payload: { question: 'When do you open?' } });
    assert.ok(i.log().includes('rate limited'), 'asking too often is written to the log');
    assert.ok(!i.log().includes(KEY), `the key is in a log line: ${i.log().slice(-400)}`);
  } finally { await i.close(); }
});

test('every log line of a request holds no credential, whatever the address and the method', async () => {
  const i = await installation({ RATE_LIMIT_ASK: '1', RATE_LIMIT_LOGIN: '1', RATE_LIMIT_WIDGET: '1', RATE_LIMIT_UPLOAD: '1', RATE_LIMIT_SETUP: '1' });
  try {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom('GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD'),
      fc.constantFrom(`/api/tenants/${KEY}/ask`, `/api/tenants/${KEY}/upload`, `/api/tenants/${KEY}/settings`, `/api/keys/${KEY}`, `/${KEY}`, `/api/tenants/${KEY}/bubble.png`),
      async (method, url) => {
        i.lines.length = 0;
        for (let n = 0; n < 4; n++) await i.app.inject({ method, url });
        assert.ok(!i.log().includes(KEY), `the key is in a log line of ${method} ${url}`);
      },
    ), { numRuns: 35 });
  } finally { await i.close(); }
});

test("a site's row id is still readable in every log line", async () => {
  const i = await installation();
  try {
    await i.app.inject({ method: 'GET', url: `/api/tenants/${SITE_ID}/settings` });
    assert.ok(i.log().includes(SITE_ID), `a row id stays readable: ${i.log().slice(0, 300)}`);
  } finally { await i.close(); }
});

test('no module writes a path to the log by a filter of its own', async () => {
  const bad = [];
  const walk = async (dir) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.name.endsWith('.js')) {
        const text = await readFile(p, 'utf8');
        const path = relative(ROOT, p).split('\\').join('/');
        if (path.endsWith('http/log-redact.js') || path.endsWith('http/log-scrub.js')) continue;
        for (const [, fields] of text.matchAll(/log\.\w+\(\{([^}]*)\}/g)) {
          // A path written under any other name is a path the logger cannot filter.
          const m = /(\w+):\s*(?:redactPath\()?\s*(?:req\.)?erPath/.exec(fields);
          if (m && m[1] !== 'path') bad.push(`${path}: the address is written as ${m[1]}, which the logger does not filter`);
        }
      }
    }
  };
  await walk(join(ROOT, 'packages/server/src'));
  assert.deepEqual(bad, [], 'a module writes a request address to the log under a name the logger does not filter');
});

test('the server configures its logger with the credential filter', async () => {
  const text = await readFile(join(ROOT, 'packages/server/src/server.js'), 'utf8');
  assert.match(text, /serializers: LOG_SERIALIZERS/);
});

test('a credential typed into the Host header or the method of a request is in no log line', async () => {
  const i = await installation();
  try {
    for (const url of ['/', '/api/health', `/api/tenants/${SITE_ID}/settings`]) {
      i.lines.length = 0;
      await i.app.inject({ method: 'GET', url, headers: { host: `${KEY}.bakery.example` } });
      assert.ok(i.lines.length > 0, 'the request is written to the log');
      assert.ok(!i.log().toLowerCase().includes(KEY.toLowerCase()), `the key is in a log line of the Host header: ${i.log().slice(-300)}`);
    }
    assert.ok(!JSON.stringify(LOG_SERIALIZERS.method(`${KEY}`)).includes(KEY), 'the logger leaves a credential in a method');
  } finally { await i.close(); }
});
