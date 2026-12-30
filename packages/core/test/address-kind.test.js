import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { isNonPublic, isLinkLocal, hostLiteral, judgeAddresses, NON_PUBLIC_V4, NON_PUBLIC_V6 } from '../src/address-kind.js';
import { inCidr, parseIp } from '../src/ip.js';
import { HOSTILE_LITERALS } from './helpers/hostile-addresses.js';
import { publicAddress } from './helpers/net.js';

/** The literal a URL parser leaves in the host. */
const literalOf = (url) => hostLiteral(new URL(url).hostname);

test('every hostile literal, in every spelling, is read by the URL parser as a non-public address', () => {
  for (const e of HOSTILE_LITERALS) {
    const lit = literalOf(e.url);
    assert.ok(lit, `${e.why}: ${e.url} gives an address`);
    assert.equal(isNonPublic(lit), true, `${e.why}: ${e.url} is not public`);
    assert.equal(isLinkLocal(lit), e.linkLocal, `${e.why}: link-local is ${e.linkLocal}`);
  }
});

test('the boundaries of every listed IPv4 range are classified', () => {
  for (const cidr of NON_PUBLIC_V4) {
    const [base, bits] = cidr.split('/');
    const b = parseIp(base).b;
    const n = (b[0] << 24 >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3];
    const size = 2 ** (32 - Number(bits));
    for (const v of [n, n + size - 1]) {
      const ip = [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].join('.');
      assert.equal(isNonPublic(ip), true, `${ip} in ${cidr}`);
    }
  }
});

test('192.0.1.0 to 192.0.1.255 is public: only 192.0.0.0/24 and 192.0.2.0/24 are listed', () => {
  assert.equal(isNonPublic('192.0.1.1'), false);
  assert.equal(isNonPublic('192.0.3.1'), false);
  assert.equal(isNonPublic('192.0.0.255'), true);
});

test('a public address embedded in IPv6 is judged by its IPv4 address in every form', () => {
  fc.assert(fc.property(fc.ipV4(), (v4) => {
    const b = v4.split('.').map(Number);
    const hex = ((b[0] << 8) | b[1]).toString(16) + ':' + ((b[2] << 8) | b[3]).toString(16);
    const forms = [`::ffff:${v4}`, `::ffff:${hex}`, `::ffff:0:${hex}`, `64:ff9b::${hex}`];
    for (const f of forms) {
      assert.equal(isNonPublic(f), isNonPublic(v4), f);
      assert.equal(isLinkLocal(f), isLinkLocal(v4), f);
      const viaUrl = literalOf(`http://[${f}]/`);
      assert.equal(isNonPublic(viaUrl), isNonPublic(v4), 'url ' + f);
    }
  }), { numRuns: 500 });
});

test('an address outside every listed range is public', () => {
  fc.assert(fc.property(fc.ipV4(), (v4) => {
    const ip = parseIp(v4);
    const listed = NON_PUBLIC_V4.some((c) => inCidr(ip, c));
    assert.equal(isNonPublic(v4), listed);
  }), { numRuns: 2000 });
  fc.assert(fc.property(fc.ipV6(), (v6) => {
    const ip = parseIp(v6);
    if (!ip || ip.v === 4) return;
    assert.equal(isNonPublic(v6), NON_PUBLIC_V6.some((c) => inCidr(ip, c)));
  }), { numRuns: 2000 });
});

test('text that is not an address is refused, never public', () => {
  for (const bad of ['', 'example.com', '1.2.3', '::g', '999.1.1.1', null, undefined]) {
    assert.equal(isNonPublic(/** @type {any} */ (bad)), true);
    assert.equal(isLinkLocal(/** @type {any} */ (bad)), true);
  }
  fc.assert(fc.property(fc.string(), (s) => {
    if (parseIp(s)) return;
    assert.equal(isNonPublic(s), true);
  }));
});

test('a host that carries no address inside it is not given one', () => {
  for (const h of ['example.com', 'www.example.com', '127.0.0.1.example.com', 'x0a.example.com', '1.2.3.4.5']) {
    assert.equal(hostLiteral(h), null, h);
  }
});

test('a set of addresses is judged by its worst member', () => {
  const pub = publicAddress();
  assert.equal(judgeAddresses([pub]), 'public');
  assert.equal(judgeAddresses([pub, '10.0.0.1']), 'private');
  assert.equal(judgeAddresses(['10.0.0.1', '169.254.1.1']), 'link-local');
  assert.equal(judgeAddresses([]), 'unresolved');
});

test('every IANA special-purpose IPv6 block that is not globally reachable is non-public, at both ends', async () => {
  const { isNonPublic } = await import('../src/address-kind.js');
  const blocks = [
    ['64:ff9b:1::', '64:ff9b:1:ffff:ffff:ffff:ffff:ffff'], ['2001:2::', '2001:2:0:ffff:ffff:ffff:ffff:ffff'],
    ['2001:10::', '2001:1f:ffff:ffff:ffff:ffff:ffff:ffff'], ['2001:20::', '2001:2f:ffff:ffff:ffff:ffff:ffff:ffff'],
    ['3fff::', '3fff:fff:ffff:ffff:ffff:ffff:ffff:ffff'], ['5f00::', '5f00:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
  ];
  for (const [a, b] of blocks) { assert.equal(isNonPublic(a), true, a); assert.equal(isNonPublic(b), true, b); }
  for (const pub of ['2001:4860:4860::8888', '2606:4700:4700::1111', '2001:30::1', '3ffe::1']) assert.equal(isNonPublic(pub), false, pub);
});

test('the IPv4 special-purpose blocks that serve no website are non-public, at both ends', () => {
  for (const [a, b] of [['192.31.196.0', '192.31.196.255'], ['192.52.193.0', '192.52.193.255'], ['192.88.99.0', '192.88.99.255'], ['192.175.48.0', '192.175.48.255']]) {
    assert.equal(isNonPublic(a), true, a);
    assert.equal(isNonPublic(b), true, b);
  }
  for (const pub of ['192.31.197.1', '192.88.98.1', '192.175.49.1', '8.8.8.8']) assert.equal(isNonPublic(pub), false, pub);
});
