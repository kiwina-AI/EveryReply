// Every address the product offers a visitor is held to one rule, whatever its
// source: a page's link, a link stored on the site, or a link carried from a
// demonstration. None of them leads into a network that is not the website's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import fc from 'fast-check';
import { linkList } from '../../../packages/core/src/answer-context.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BAKERY = 'https://www.bakery.example/';

/** Hosts inside a network that is not the website's. */
const PRIVATE_HOSTS = ['10.0.0.1', '10.255.255.254', '172.16.0.5', '172.31.255.1', '192.168.0.1', '192.168.1.1:8080',
  '169.254.169.254', '127.0.0.1', '127.0.0.1:9000', '[::1]', '[fe80::1]', '[fc00::1]', '0.0.0.0', 'localhost',
  'localhost:3000', 'store.localhost'];
/** Hosts of the open internet. */
const PUBLIC_HOSTS = ['www.bakery.example', 'shop.bakery.example', 'maps.example.com', '93.184.216.34'];

test('a link stored on the site never leads into a private network', () => {
  for (const host of PRIVATE_HOSTS) {
    const url = `http://${host}/admin`;
    const out = linkList([{ url, text: 'Our order form' }], [], [], BAKERY);
    assert.deepEqual(out.urls, [], `a stored link to ${host} was offered to a visitor`);
    assert.equal(out.block, '', `a stored link to ${host} was written into the link list`);
  }
});

test("a link stored on the site is still offered when it is of the open internet", () => {
  for (const host of PUBLIC_HOSTS) {
    const url = `https://${host}/order`;
    const out = linkList([{ url, text: 'Our order form' }], [], [], BAKERY);
    assert.deepEqual(out.urls, [url], `a stored link to ${host} is offered`);
  }
});

test("a page's link and a stored link are held to the same rule", () => {
  fc.assert(fc.property(
    fc.constantFrom(...PRIVATE_HOSTS), fc.constantFrom('http', 'https'), fc.constantFrom('/', '/admin', '/metadata/v1/'),
    (host, scheme, path) => {
      const url = `${scheme}://${host}${path}`;
      const stored = linkList([{ url, text: 'Order form' }], [], [], BAKERY);
      const fromPage = linkList([], [[{ url, label: 'Order form' }]], [], BAKERY);
      assert.deepEqual(stored.urls, [], `a stored link to ${url} was offered`);
      assert.deepEqual(fromPage.urls, [], `a page's link to ${url} was offered`);
    },
  ), { numRuns: 200 });
});

test("a website that runs on a private address may still name its own host", () => {
  // A bakery whose site is reached at http://192.168.1.50/ may link to its own host, never to another.
  const own = linkList([{ url: 'http://192.168.1.50/order', text: 'Order form' }], [], [], 'http://192.168.1.50/');
  assert.deepEqual(own.urls, ['http://192.168.1.50/order'], 'a site may name its own host');
  const other = linkList([{ url: 'http://192.168.1.51/order', text: 'Order form' }], [], [], 'http://192.168.1.50/');
  assert.deepEqual(other.urls, [], 'a site on a private address offered a link to another private host');
});

test('every source of an offered address passes the private-network rule', () => {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  walk(join(ROOT, 'packages', 'core', 'src'));
  // A module that builds the list of addresses offered with an answer.
  const subjects = out.filter((m) => /rankLinks\(/.test(m.text) && !m.path.endsWith('action-links.js'));
  assert.ok(subjects.length >= 2, `${subjects.length} modules build offered addresses`);
  const bad = subjects.filter((m) => !/intoPrivateNetwork\(/.test(m.text))
    .map((m) => `${m.path}: an offered address is built without the private-network rule`);
  assert.deepEqual(bad, [], 'a source of offered addresses does not apply the private-network rule');
});
