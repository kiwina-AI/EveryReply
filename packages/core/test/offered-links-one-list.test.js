// Every place that offers a link to a reader takes the list from one maker, so a
// stored link into a private network is left out of the visitor's answer and of a
// curated answer drafted for the operator alike.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import fc from 'fast-check';
import { linkList, offerableLinks } from '../../../packages/core/src/answer-context.js';
import { draftStarter } from '../../../packages/core/src/answer-starter.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Addresses inside a private network, each a place the bakery's website must never send a reader. */
const PRIVATE = [
  'http://192.168.1.10/admin', 'http://10.0.0.5/status', 'http://172.16.4.9/', 'http://127.0.0.1:8080/metrics',
  'http://localhost/secrets', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/', 'http://0.0.0.0/',
];
const SITE = 'https://www.bakery.example/';

/** A page of the bakery's website whose text is long enough to be read. @param {string} title */
const pageModel = (title, actionLinks = []) => ({
  text: `${title} is described here at length for the assistant to read and use in an answer. `.repeat(4),
  lang: 'en', title, actionLinks,
});

test('a stored link into a private network is in no list of links a reader may be offered', () => {
  for (const url of PRIVATE) {
    const site = [{ url, text: 'Our ordering system' }, { url: 'https://www.bakery.example/cakes', text: 'Cakes' }];
    assert.deepEqual(offerableLinks(site, [], [], SITE).map((l) => l.url), ['https://www.bakery.example/cakes'],
      `${url} is offered as a link`);
    assert.deepEqual(linkList(site, [], [], SITE).urls, ['https://www.bakery.example/cakes'], `${url} reaches the answer's link block`);
  }
});

test('a curated answer drafted for the operator offers no link into a private network', async () => {
  const site = {
    name: 'The bakery', site_url: SITE, excludes: [],
    site_index: [{ url: 'https://www.bakery.example/cakes', slug: 'cakes' }, { url: 'https://www.bakery.example/hours', slug: 'hours' }],
    site_links: [{ url: 'http://192.168.1.10/admin', text: 'Our ordering system' }, { url: 'https://www.bakery.example/order', text: 'Order a cake' }],
  };
  let offered = '';
  const deps = {
    model: () => ({ complete: async (req) => { offered = req.user; return { value: { items: [] } }; } }),
    readPage: async (url) => ({ url, model: pageModel(url, [{ url: 'http://10.0.0.5/status', label: 'Order status' }, { url: 'https://www.bakery.example/hours', label: 'Opening hours' }]) }),
  };
  await draftStarter({ site }, deps);
  assert.ok(offered.includes('https://www.bakery.example/order'), 'a stored link of the website reaches the draft');
  for (const url of ['http://192.168.1.10/admin', 'http://10.0.0.5/status']) {
    assert.ok(!offered.includes(url), `the draft offered ${url}, a link into a private network`);
  }
});

test('no address of a private network survives either maker, whatever the site', () => {
  fc.assert(fc.property(
    fc.constantFrom(...PRIVATE), fc.constantFrom('', SITE, 'https://shop.bakery.example/'),
    fc.constantFrom('Our ordering system', '', 'Status'),
    (url, siteUrl, label) => {
      assert.deepEqual(offerableLinks([{ url, text: label }], [[{ url, label }]], [], siteUrl), [], `${url} is offered with the site address ${JSON.stringify(siteUrl)}`);
    },
  ), { numRuns: 200 });
});

/** Modules that collect and store a website's own action links, and offer no link to a reader. */
const COLLECTS = new Set(['packages/server/src/sites/learn.js']);

test('every module that offers links to a reader takes them from the one maker', () => {
  const bad = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) {
        const text = readFileSync(p, 'utf8');
        const path = relative(ROOT, p).split('\\').join('/');
        if (path.endsWith('core/src/answer-context.js') || COLLECTS.has(path)) continue;
        // A module that walks the stored links and a page's action links together builds a list of links.
        if (/site_links/.test(text) && /actionLinks/.test(text) && !/offerableLinks|linkList/.test(text)) bad.push(path);
      }
    }
  };
  for (const pkg of ['core', 'server', 'widget', 'try', 'worker']) {
    try { walk(join(ROOT, 'packages', pkg, 'src')); } catch { /* a package without a source folder here */ }
  }
  assert.deepEqual(bad, [], 'a module builds its own list of links for a reader');
});
