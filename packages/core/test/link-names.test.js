// One address a page names twice, in its menu and in its call to action, is offered
// under every name: a visitor who asks for either name is given the address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { pageModel } from '../src/page-model.js';
import { linkList, LINKS_CONSIDERED } from '../src/answer-context.js';
import { ACTION_LINKS_PER_PAGE } from '../src/action-links.js';
import { draftStarter } from '../src/answer-starter.js';

const SITE = 'https://www.bakery.example/';
const PARTNER = `${SITE}partner`;
const HOME = '<nav><a href="/partner">Partner program</a><a href="/hours">Hours</a></nav><main><a href="/partner">To the cake planner</a><a href="/partner"> to the CAKE planner </a></main>';

test('a call to action keeps its name when the menu gives the same address another', () => {
  const links = pageModel(HOME, SITE).actionLinks;
  assert.deepEqual(links.filter((l) => l.url === PARTNER).map((l) => l.label), ['Partner program', 'To the cake planner']);
  const list = linkList([], [links], [], SITE);
  for (const name of ['Partner program', 'To the cake planner']) assert.ok(list.block.includes(`- ${name} -> ${PARTNER}`), name);
  assert.deepEqual(list.urls, [PARTNER, `${SITE}hours`], 'an address is counted once');
});

test('a stored link of the website does not hide the name a page gives its address', () => {
  const list = linkList([{ text: 'Partner program', url: PARTNER }], [[{ url: PARTNER, label: 'To the cake planner' }]], [], SITE);
  assert.ok(list.block.includes(`- To the cake planner -> ${PARTNER}`));
});

test('a draft for the operator is given every name of an address', async () => {
  let asked = '';
  const model = { ...pageModel(HOME, SITE), text: 'The bakery makes celebration cakes to order every day of the week. '.repeat(4) };
  await draftStarter({ site: { name: 'The bakery', site_url: SITE, excludes: [], site_index: [{ url: SITE, slug: 'home' }], site_links: [] } },
    { model: () => ({ complete: async (req) => { asked = req.user; return { value: { items: [] } }; } }), readPage: async (url) => ({ url, model }) });
  for (const name of ['Partner program', 'To the cake planner']) assert.ok(asked.includes(`- ${name} -> ${PARTNER}`), name);
});

test('every distinct name of an address is held, and no further name displaces an address', () => {
  fc.assert(fc.property(fc.array(fc.record({ path: fc.integer({ min: 0, max: 60 }), name: fc.constantFrom('Cakes', 'Bread', 'Planner', 'Hours', 'Visit') }), { maxLength: 150 }), (items) => {
    const html = items.map((i) => `<a href="/p${i.path}">${i.name}</a>`).join('');
    const links = pageModel(html, SITE).actionLinks;
    const pairs = new Set(items.map((i) => `${SITE}p${i.path} ${i.name}`));
    assert.deepEqual(new Set(links.map((l) => `${l.url} ${l.label}`)), pairs);
    assert.equal(links.length, pairs.size);
    const urls = linkList([], [links], [], SITE).urls;
    assert.deepEqual(urls, [...new Set(items.map((i) => `${SITE}p${i.path}`))].slice(0, LINKS_CONSIDERED));
  }));
});

test('the names of one address are bounded, and the bound is recorded', () => {
  const m = pageModel(Array.from({ length: 1000 }, (_, i) => `<a href="/partner">Name ${i}</a>`).join(''), SITE);
  assert.equal(m.actionLinks.length, ACTION_LINKS_PER_PAGE + 1);
  assert.deepEqual(m.truncations, [{ what: 'action-link-names', kept: ACTION_LINKS_PER_PAGE, total: 999 }]);
});
