// A link the product offers a visitor never sends them into a network that is
// not the website's: a link-local address anywhere, and a private address or a
// loopback name on any other host than the page's own, are left out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { collectActionLinks } from '../../../packages/core/src/page-links.js';

const PAGE = 'https://www.bakery.example/menu';

/** A link element as the page parser hands it over. */
const link = (href, text = 'Order now') => ({
  tagName: 'a',
  attrs: [{ name: 'href', value: href }],
  childNodes: [{ nodeName: '#text', value: text }],
});

/** Hosts that stand inside a network the visitor's browser can reach privately. */
const privateHosts = fc.constantFrom(
  '10.0.0.1', '10.255.255.254', '172.16.0.5', '172.31.255.1', '192.168.1.1', '127.0.0.1', '127.1',
  '169.254.169.254', '[::1]', '[fe80::1]', '[fc00::1]', '0.0.0.0', 'localhost', 'admin.localhost',
  '[::ffff:127.0.0.1]', '192.168.0.1:8080', '[fd00::2]:9000',
);

/** Hosts of the open internet, which a link may name. */
const publicHosts = fc.constantFrom(
  'www.bakery.example', 'shop.bakery.example', 'www.supplier.example', 'maps.example', '93.184.216.34', '[2606:2800:220:1:248:1893:25c8:1946]',
);

const scheme = fc.constantFrom('http', 'https');
const path = fc.constantFrom('', '/', '/order', '/order?x=1', '/a/b/c');

test('property: no link into a private network is offered', () => {
  fc.assert(fc.property(privateHosts, scheme, path, (host, s, p) => {
    const href = `${s}://${host}${p}`;
    const out = collectActionLinks([link(href)], PAGE, []);
    assert.deepEqual(out, [], `the link ${href} was offered`);
  }), { numRuns: 400 });
});

test('property: a link of the open internet is still offered', () => {
  fc.assert(fc.property(publicHosts, scheme, path, (host, s, p) => {
    const href = `${s}://${host}${p}`;
    const out = collectActionLinks([link(href)], PAGE, []);
    assert.equal(out.length, 1, `the link ${href} was left out`);
  }), { numRuns: 200 });
});

test("a link to the bakery's own host is offered even where the website itself is on a private address", () => {
  const page = 'http://192.168.1.50/menu';
  const out = collectActionLinks([link('http://192.168.1.50/order')], page, []);
  assert.equal(out.length, 1, "the website's own host was left out");
  assert.deepEqual(collectActionLinks([link('http://192.168.1.51/order')], page, []), [], 'another private host was offered');
});

test('a link-local address is left out even on the page\'s own host', () => {
  const page = 'http://169.254.169.254/menu';
  assert.deepEqual(collectActionLinks([link('http://169.254.169.254/token')], page, []), [], 'a link-local address was offered');
});
