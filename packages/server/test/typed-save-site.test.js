// A value the operator typed is saved to the site it was typed for, even when
// another site is opened before the save goes out: the open site governs what is
// drawn, never whether a save already typed is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import '../../../packages/server/test/helpers/browser-modules.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** A page enough for the console's modules to load in Node; nothing is drawn here. */
function page() {
  const el = () => ({
    style: { setProperty() {} }, setAttribute() {}, append() {}, appendChild() {}, remove() {},
    addEventListener() {}, insertBefore() {}, content: { cloneNode: () => ({}) },
  });
  globalThis.document = /** @type {any} */ ({
    createElement: el, createElementNS: el, createTextNode: () => ({}), createComment: () => ({}),
    createTreeWalker: () => ({ nextNode: () => null, currentNode: null }),
    head: el(), body: el(), addEventListener() {}, visibilityState: 'visible',
  });
  globalThis.window = /** @type {any} */ (globalThis);
  if (typeof globalThis.addEventListener !== 'function') globalThis.addEventListener = () => {};
}

/** The requests the console sends, with whether each was stopped before it was sent. */
function recorder() {
  const sent = [];
  globalThis.fetch = /** @type {any} */ (async (url, o) => {
    if (o?.signal?.aborted) {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    }
    sent.push(String(url));
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  });
  return sent;
}

const BAKERY = '3f2a9c1e-1111-4000-8000-00000000bake';
const OTHER = '3f2a9c1e-2222-4000-8000-0000000othe';

test('a greeting typed for one site is saved to that site after another site is opened', async () => {
  page();
  const sent = recorder();
  const { setCurrent } = await import('../../../packages/server/ui/console/lib/site.js');
  const { autosave } = await import('../../../packages/server/ui/console/lib/autosave.js');
  sent.length = 0;
  setCurrent(BAKERY);
  const handlers = autosave('appearance', 'greeting', (scope, value) => scope.api('/settings', { method: 'PATCH', body: JSON.stringify({ greeting: value }) }));
  handlers.input(/** @type {any} */ ({ target: { type: 'text', value: 'Fresh bread from six.' } }));
  // The operator opens another site before the field loses focus.
  setCurrent(OTHER);
  handlers.blur();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(sent, [`/api/tenants/${BAKERY}/settings`], 'the greeting typed for the bakery was not saved to the bakery');
});

test('a value typed and left unchanged for the open site is saved once', async () => {
  page();
  const sent = recorder();
  const { setCurrent } = await import('../../../packages/server/ui/console/lib/site.js');
  const { autosave } = await import('../../../packages/server/ui/console/lib/autosave.js');
  setCurrent(BAKERY);
  sent.length = 0;
  const handlers = autosave('appearance', 'headline', (scope, value) => scope.api('/settings', { method: 'PATCH', body: JSON.stringify({ headline: value }) }));
  handlers.input(/** @type {any} */ ({ target: { type: 'text', value: 'The bakery' } }));
  handlers.blur();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(sent, [`/api/tenants/${BAKERY}/settings`], 'a typed value for the open site is saved');
});

test('the lasting scope keeps the site and stops nothing, and draws only for the open site', async () => {
  page();
  recorder();
  const { setCurrent, forSite } = await import('../../../packages/server/ui/console/lib/site.js');
  setCurrent(BAKERY);
  const scope = forSite();
  assert.equal(typeof scope.lasting, 'function', 'the one scope offers no scope for a save already typed');
  const lasting = scope.lasting();
  assert.equal(lasting.site, BAKERY, 'the scope for a save already typed lost the site it was typed for');
  setCurrent(OTHER);
  assert.equal(lasting.live(), false, 'the scope knows the site it belongs to is no longer open');
  let drew = false;
  lasting.paint(() => { drew = true; });
  assert.equal(drew, false, 'a save for a site no longer open drew on the screen');
});

test('every pending save is carried out through the scope a change of site does not stop', () => {
  const dir = join(ROOT, 'packages/server/ui/console/lib');
  const text = readFileSync(join(dir, 'autosave.js'), 'utf8');
  assert.match(text, /save\(scope\.lasting\(\)/, 'a pending save is sent through a scope a change of the open site stops');
  const flush = text.slice(text.indexOf('function flush('), text.indexOf('export function autosave'));
  assert.ok(!/if \(!scope\.live\(\)/.test(flush), 'a pending save is dropped when the site it was typed for is no longer open');
  // No console module may keep a save of its own beside the one mechanism.
  const bad = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.js') || name === 'autosave.js') continue;
    const body = readFileSync(join(dir, name), 'utf8');
    if (/pending\.set\(|queue = queue\.then/.test(body)) bad.push(relative(ROOT, join(dir, name)).split('\\').join('/'));
  }
  assert.deepEqual(bad, [], 'a console module holds pending saves of its own beside the one mechanism');
});

test('a save that throws anything, a value with no name included, never stops the saves after it', async () => {
  page();
  recorder();
  const { setCurrent } = await import('../../../packages/server/ui/console/lib/site.js');
  const { autosave } = await import('../../../packages/server/ui/console/lib/autosave.js');
  setCurrent(BAKERY);
  const saved = [];
  for (const thrown of [null, undefined, 'a string', 42]) {
    const bad = autosave('appearance', 'title', async () => { throw thrown; });
    bad.change(/** @type {any} */ ({ target: { type: 'text', value: `bad ${String(thrown)}` } }));
  }
  const good = autosave('appearance', 'greeting', async (_scope, value) => { saved.push(value); });
  good.change(/** @type {any} */ ({ target: { type: 'text', value: 'Fresh bread from six.' } }));
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(saved, ['Fresh bread from six.'], 'a failed save stopped every save queued after it');
});
