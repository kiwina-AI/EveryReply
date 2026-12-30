// A link a page offers never sends a visitor into a network that is not the page's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { intoPrivateNetwork } from '../src/page-links.js';

test('link-local anywhere, and private or loopback on another host, are refused; the page\'s own host is kept', () => {
  const page = 'https://www.bakery.example/';
  const no = (href, p = page) => assert.equal(intoPrivateNetwork(new URL(href), p), true, href);
  const ok = (href, p = page) => assert.equal(intoPrivateNetwork(new URL(href), p), false, href);
  no('http://169.254.169.254/latest/meta-data/');
  no('http://127.0.0.1:8080/');
  no('http://192.168.1.1/admin');
  no('http://[::1]/');
  no('http://localhost/');
  no('http://printer.localhost/');
  no('http://169.254.1.1/', 'http://169.254.1.1/');
  ok('https://www.bakery.example/order');
  ok('https://maps.example.com/bakery');
  ok('http://10.0.0.5/menu', 'http://10.0.0.5/');
  ok('https://8.8.8.8/');
});

test('a stored site link into a private network is never offered to the model', async () => {
  const { linkList } = await import('../src/answer-context.js');
  const site = 'https://www.bakery.example/';
  const { urls } = linkList([{ text: 'Metadata', url: 'http://169.254.169.254/latest/' }, { text: 'Router', url: 'http://192.168.1.1/' }, { text: 'Order', url: 'https://www.bakery.example/order' }], [], [], site);
  assert.deepEqual(urls, ['https://www.bakery.example/order']);
});

test('every builder of an offered-link list takes the one list that refuses private networks', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { offerableLinks } = await import('../src/answer-context.js');
  const got = offerableLinks([{ url: 'http://10.0.0.5/admin', text: 'Admin' }, { url: 'https://www.bakery.example/menu', text: 'Menu' }],
    [[{ url: 'http://169.254.169.254/latest', label: 'Meta' }, { url: 'https://www.bakery.example/menu', label: 'Again' }]], [], 'https://www.bakery.example/');
  assert.deepEqual(got, [{ url: 'https://www.bakery.example/menu', label: 'Menu' }, { url: 'https://www.bakery.example/menu', label: 'Again' }]);
  const dir = new URL('../src/', import.meta.url);
  const readers = readdirSync(dir).filter((n) => n.endsWith('.js') && /site_links/.test(readFileSync(new URL(n, dir), 'utf8')));
  assert.ok(readers.length >= 2, `${readers.length} modules read the stored site links`);
  const builders = readers.filter((n) => /actionLinks/.test(readFileSync(new URL(n, dir), 'utf8')) || /linkList/.test(readFileSync(new URL(n, dir), 'utf8')));
  const own = builders.filter((n) => !/offerableLinks\(|linkList\(/.test(readFileSync(new URL(n, dir), 'utf8')));
  assert.deepEqual(own, [], 'a module builds its own offered-link list');
});

test('a stored link is offered as the one link maker writes it: never with a user name, a password or another scheme', async () => {
  const { offerableLinks } = await import('../src/answer-context.js');
  const got = offerableLinks([
    { url: 'https://user:secret@www.bakery.example/menu', text: 'Menu' },
    { url: 'javascript:alert(1)', text: 'Order' },
    { url: 'https://www.bakery.example/book#top', text: 'Book' },
  ], [], [], 'https://www.bakery.example/');
  assert.deepEqual(got.map((l) => l.url), ['https://www.bakery.example/menu', 'https://www.bakery.example/book#top']);
});
