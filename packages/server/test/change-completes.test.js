// Opening another site stops what the console was reading, never what it has
// already changed: a read carries the signal that a change of site stops, and a
// request that changes something carries none and runs to the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import fc from 'fast-check';
import '../../../packages/server/test/helpers/browser-modules.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BAKERY = '3f2a9c1e-1111-4000-8000-00000000bake';
const OTHER = '3f2a9c1e-2222-4000-8000-0000000othe';
/** The methods that change something, and the methods that read. */
const CHANGES = ['POST', 'PUT', 'PATCH', 'DELETE'];
const READS = ['GET', 'HEAD'];

/** The requests the console sends: the address, the method, and whether it was stopped. */
function recorder() {
  const sent = [];
  globalThis.fetch = /** @type {any} */ ((url, o) => new Promise((resolve, reject) => {
    const fail = () => { const err = new Error('aborted'); err.name = 'AbortError'; reject(err); };
    if (o?.signal?.aborted) return fail();
    o?.signal?.addEventListener?.('abort', fail);
    // The server answers after a moment, as a real one does: a request in flight can be stopped.
    setTimeout(() => {
      if (o?.signal?.aborted) return;
      sent.push({ url: String(url), method: String(o?.method ?? 'GET').toUpperCase(), stoppable: Boolean(o?.signal) });
      resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
    }, 20);
  }));
  return sent;
}

test('a change sent before another site is opened still reaches the server', async () => {
  const sent = recorder();
  const { setCurrent, forSite } = await import('../../../packages/server/ui/console/lib/site.js');
  setCurrent(BAKERY);
  const scope = forSite();
  sent.length = 0;
  const change = scope.api('/settings', { method: 'PATCH', body: JSON.stringify({ enabled: false }) });
  setCurrent(OTHER);
  await change;
  assert.deepEqual(sent.map((x) => `${x.method} ${x.url}`), [`PATCH /api/tenants/${BAKERY}/settings`],
    'the change the operator made was stopped by opening another site');
});

test('a read sent before another site is opened is stopped', async () => {
  recorder();
  const { setCurrent, forSite } = await import('../../../packages/server/ui/console/lib/site.js');
  setCurrent(BAKERY);
  const scope = forSite();
  const read = scope.api('/overview');
  setCurrent(OTHER);
  await assert.rejects(read, (err) => err.name === 'AbortError', 'a read is stopped when another site is opened');
});

test('every method that changes something is sent unstoppable, and every read stoppable', async () => {
  const sent = recorder();
  const { setCurrent, forSite } = await import('../../../packages/server/ui/console/lib/site.js');
  setCurrent(BAKERY);
  const scope = forSite();
  await fc.assert(fc.asyncProperty(fc.constantFrom(...CHANGES, ...READS), fc.constantFrom('/settings', '/overview', '/docs'), async (method, path) => {
    sent.length = 0;
    await scope.api(path, { method });
    assert.equal(sent.length, 1, `${method} ${path} was not sent`);
    assert.equal(sent[0].stoppable, READS.includes(method), `${method} ${path} carries ${sent[0].stoppable ? 'the signal a change of site stops' : 'no signal'}`);
  }), { numRuns: 30 });
});

test('a saved field reaches the record of the site it belongs to, whichever site is open', async () => {
  recorder();
  const { setCurrent, forSite } = await import('../../../packages/server/ui/console/lib/site.js');
  const { patchSite } = await import('../../../packages/server/ui/console/lib/sites.js');
  const { state, update } = await import('../../../packages/server/ui/console/lib/store.js');
  update((s) => { s.sites = [{ id: BAKERY, name: 'The bakery', enabled: true }, { id: OTHER, name: 'The other site', enabled: true }]; });
  setCurrent(BAKERY);
  const scope = forSite();
  setCurrent(OTHER);
  patchSite(scope, { enabled: false });
  assert.equal(state.sites.find((x) => x.id === BAKERY).enabled, false, "the bakery's record kept the value it no longer has");
  assert.equal(state.sites.find((x) => x.id === OTHER).enabled, true, "the open site's record took another site's change");
});

test('no console module writes into the site list or stops a change of its own', () => {
  const bad = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) {
        const text = readFileSync(p, 'utf8');
        const path = relative(ROOT, p).split('\\').join('/');
        if (path.endsWith('console/lib/sites.js') || path.endsWith('console/lib/site.js')) continue;
        // One place brings a site's record up to date; one place decides what a change of site stops.
        // Reading the open site's record is every screen's business; writing one is not.
        if (/s\.sites\.find\([^)]*\)[^;]*(Object\.assign|\)\s*\.\w+\s*=|;\s*if \(site\) site\.)/.test(text) || /\bsite\.\w+ = /.test(text)) bad.push(`${path}: writes into the site list`);
        for (const [i, line] of text.split('\n').entries()) {
          if (/method:\s*'(POST|PUT|PATCH|DELETE)'/.test(line) && /signal/.test(line)) bad.push(`${path}:${i + 1}: sends a change that a change of site stops`);
        }
      }
    }
  };
  walk(join(ROOT, 'packages/server/ui/console'));
  assert.deepEqual(bad, [], 'a console module keeps its own copy of a shared rule');
});
