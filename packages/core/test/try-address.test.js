import { test } from 'node:test';
import assert from 'node:assert/strict';
import { domainToUnicode } from 'node:url';
import fc from 'fast-check';
import { checkSiteAddress, acceptableHost, displayHost, demoHost } from '../src/try/address.js';
import { decodeLabel } from '../src/try/punycode.js';

// Hyphens in the third and fourth places are reserved for encoded labels ("xn--0" is no name): never a plain label.
const label = fc.stringMatching(/^[a-z0-9]([a-z0-9-]{0,10}[a-z0-9])?$/).filter((l) => l.slice(2, 4) !== '--');
const tld = fc.stringMatching(/^[a-z]{2,6}$/);

test('property: a dotted name with a letter ending becomes its https origin with a trailing slash', () => {
  fc.assert(fc.property(fc.array(label, { minLength: 1, maxLength: 3 }), tld, fc.webPath(), (labels, end, path) => {
    const host = [...labels, end].join('.');
    const r = checkSiteAddress(`  ${host}${path}?q=1#x `);
    return r.ok === true && r.origin === `https://${host}/`;
  }));
});

test('property: anything longer than 300 characters is refused, and the refusal keeps the trimmed input', () => {
  fc.assert(fc.property(fc.string({ minLength: 301, maxLength: 400 }), (s) => {
    const r = checkSiteAddress(s);
    return r.ok === false && r.entered === s.trim();
  }));
  const longest = `https://${'a'.repeat(50)}.${'b'.repeat(50)}.${'c'.repeat(50)}.${'d'.repeat(50)}.${'e'.repeat(84)}.com`;
  assert.equal(longest.length, 300);
  assert.equal(checkSiteAddress(longest).ok, true);
  assert.equal(checkSiteAddress(longest + 'x').ok, false);
});

test('schemes, literals and endings are judged by one rule', () => {
  const ok = (s, origin) => assert.deepEqual(checkSiteAddress(s), { ok: true, origin }, s);
  const no = (s) => assert.equal(checkSiteAddress(s).ok, false, s);
  ok('HTTP://Shop.Example.COM/a', 'http://shop.example.com/');
  ok('shop.example.com:8443', 'https://shop.example.com:8443/');
  ok('203.0.113.9', 'https://203.0.113.9/');
  ok('münchen.example', 'https://xn--mnchen-3ya.example/');
  ok('shop.xn--p1ai', 'https://shop.xn--p1ai/');
  for (const s of ['', '   ', 'localhost', 'ftp://example.com', 'javascript:alert(1)', 'example.c', 'example.123', 'http://[::1]/', 'a..example.com', 'exa mple.example']) no(s);
  for (const s of [null, 42, {}, ['example.com']]) no(s);
  assert.equal(acceptableHost('a.b'), false);
});

test('property: punycode labels decode as the platform decodes them', () => {
  fc.assert(fc.property(fc.string({ minLength: 1, maxLength: 12 }).filter((s) => /^[\p{L}\p{N}]+$/u.test(s)), (word) => {
    const ascii = new URL(`https://${word}.example/`).hostname;
    return displayHost(ascii) === domainToUnicode(ascii);
  }));
  assert.equal(decodeLabel('!!!'), null);
  assert.equal(displayHost('xn--zz-!!.example'), 'xn--zz-!!.example');
});

test('the host a demonstration is matched by drops one leading www', () => {
  assert.equal(demoHost('https://WWW.Shop.example.com/x'), 'shop.example.com');
  assert.equal(demoHost('not a url'), '');
});
