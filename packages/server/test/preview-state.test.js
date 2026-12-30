// The render state the Preview screen reads follows the outcome of the render:
// a render that fails never leaves the screen told that a rendered page is
// ready. Every state the service writes is found by searching the module, so a
// state added later joins the subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRenders, WAIT_MS, STATE_MS } from '../src/preview/renders.js';

const SOURCE = readFileSync(new URL('../src/preview/renders.js', import.meta.url), 'utf8');
const THIN = '<html><body><x-app></x-app><x-b></x-b><x-c></x-c></body></html>';
const RICH = '<html><body><main>' + '<p>Handmade ceramics, glazed and fired in the studio.</p>'.repeat(10) + '</main></body></html>';
const SITE = 's1';
const PAGE = 'https://www.bakery.example/';

/** Every state the service writes, by search rather than by name. */
const STATES = [...new Set([...SOURCE.matchAll(/setState\([^,]+,\s*'(\w+)'\)/g)].map((m) => m[1]))].sort();

/** A renderer that answers after a delay, with the page or with a fault. */
function slowRenderer(ms, answer) {
  return {
    configured: true,
    calls: 0,
    async render() {
      this.calls += 1;
      await new Promise((r) => setTimeout(r, ms));
      if (answer === null) throw new Error('the renderer is down');
      return answer;
    },
  };
}

test('every state the service writes is driven by this case', () => {
  assert.deepEqual(STATES, ['pending', 'ready', 'served'], `states found: ${STATES.join(', ')}`);
  assert.ok(/stateOf/.test(SOURCE), 'the state is never read');
});

test('a render that comes back later than the wait leaves the state pending, then ready', async () => {
  const renderer = slowRenderer(WAIT_MS + 150, RICH);
  const r = createRenders({ renderer });
  const first = await r.choose(SITE, PAGE, THIN);
  assert.deepEqual(first, { holding: true }, 'the page was not held');
  assert.equal(r.stateOf(SITE), 'pending');
  await new Promise((res) => setTimeout(res, WAIT_MS + 400));
  assert.equal(r.stateOf(SITE), 'ready', 'a render that came back left the state pending');
  assert.deepEqual(await r.choose(SITE, PAGE, THIN), { html: RICH, rendered: true });
});

test('a render that fails later than the wait never leaves the state ready', async () => {
  const renderer = slowRenderer(WAIT_MS + 150, null);
  const r = createRenders({ renderer });
  assert.deepEqual(await r.choose(SITE, PAGE, THIN), { holding: true });
  assert.equal(r.stateOf(SITE), 'pending');
  await new Promise((res) => setTimeout(res, WAIT_MS + 400));
  assert.equal(r.stateOf(SITE), 'served', 'a failed render left the screen holding, or told it a rendered page is ready');
  assert.deepEqual(await r.choose(SITE, PAGE, THIN), { html: THIN, rendered: false }, 'the page served is the one the website gave');
  assert.equal(renderer.calls, 1);
});

test('a render refused for holding too little text never leaves the state ready', async () => {
  const served = '<html><body>' + '<p>words on the page as served</p>'.repeat(20) + '<x-a></x-a><x-b></x-b><x-c></x-c></body></html>';
  const renderer = slowRenderer(WAIT_MS + 150, '<html><body><p>short</p></body></html>');
  const r = createRenders({ renderer });
  assert.deepEqual(await r.choose(SITE, served, served), { holding: true });
  await new Promise((res) => setTimeout(res, WAIT_MS + 400));
  assert.equal(r.stateOf(SITE), 'served', 'a render with too little text left the screen holding, or told it a rendered page is ready');
});

test('a state the service wrote lapses, and a site nobody rendered has no state', async () => {
  let clock = 0;
  const r = createRenders({ renderer: slowRenderer(0, RICH), now: () => clock });
  assert.equal(r.stateOf('never-rendered'), 'none');
  r.setState(SITE, 'ready');
  assert.equal(r.stateOf(SITE), 'ready');
  clock += STATE_MS;
  assert.equal(r.stateOf(SITE), 'none');
});
