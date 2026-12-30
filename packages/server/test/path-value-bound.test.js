// A value the product stores can be written out in a request path: the bound the
// router puts on one path value admits the longest stored value, every character
// percent-encoded. A session id of sixty-four Hebrew letters is one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import fc from 'fast-check';
import { sitesApp, as, addSite } from '../../../packages/server/test/helpers/sites-app.js';
import { SESSION_ID_MAX } from '../../../packages/core/src/store-rules.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const req = (a, method, url, who = 'full') => a.inject({ method, url, headers: as(a, who) });

/** Characters outside the ASCII set, each three bytes written out as nine characters. */
const WIDE = ['\u05e9', '\u20ac', '\u4e2d', '\u0905'];

test('a conversation whose session id is sixty-four Hebrew letters can be deleted', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const session = '\u05e9'.repeat(SESSION_ID_MAX);
    await a.store.addConversation(id, { question: 'When do you bake?', answer: 'From six.', session_id: session });
    const listed = (await req(a, 'GET', `/api/tenants/${id}/conversations`, 'read')).json().sessions.map((x) => x.id);
    assert.deepEqual(listed, [session], 'the conversation is listed under the session id stored');
    const out = await req(a, 'DELETE', `/api/tenants/${id}/conversations/${encodeURIComponent(session)}`);
    assert.equal(out.statusCode, 200, `the deletion answered ${out.statusCode}: the path value was refused before the route`);
    assert.deepEqual(out.json(), { removed: 1 }, 'the conversation of a long encoded session id was not deleted');
  } finally { await a.close(); }
});

test('a session id of any alphabet at the bound can be deleted', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    await fc.assert(fc.asyncProperty(fc.constantFrom(...WIDE), async (ch) => {
      const session = ch.repeat(SESSION_ID_MAX);
      await a.store.addConversation(id, { question: 'q', answer: 'a', session_id: session });
      const out = await req(a, 'DELETE', `/api/tenants/${id}/conversations/${encodeURIComponent(session)}`);
      assert.deepEqual(out.json(), { removed: 1 }, `a session id of ${JSON.stringify(ch)} at the bound was not deleted`);
    }), { numRuns: WIDE.length * 2 });
  } finally { await a.close(); }
});

test('the router bound on a path value is taken from the stored bound, never written as a number', () => {
  const app = readFileSync(join(ROOT, 'packages/server/src/http/app.js'), 'utf8');
  const line = app.split('\n').find((l) => l.includes('maxParamLength'));
  assert.ok(line, 'the application sets a bound on a path value');
  assert.match(line, /[A-Z][A-Z0-9_]*_MAX/, `the bound on a path value is written out: ${line.trim()}`);
  assert.match(line, /\*\s*9|\*\s*SESSION_ID_MAX|SESSION_ID_MAX\s*\*/, `the bound leaves no room for percent-encoding: ${line.trim()}`);
});

test('no route module puts a bound of its own on a path value', () => {
  const bad = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, name.name);
      if (name.isDirectory()) walk(p);
      else if (name.name.endsWith('.js')) {
        const text = readFileSync(p, 'utf8');
        const path = relative(ROOT, p).split('\\').join('/');
        if (path.endsWith('server/src/http/app.js')) continue;
        if (/maxParamLength/.test(text)) bad.push(path);
      }
    }
  };
  walk(join(ROOT, 'packages/server/src'));
  assert.deepEqual(bad, [], 'a module beside the application sets its own bound on a path value');
});
