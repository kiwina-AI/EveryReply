// The caller's address comes from the forwarding header only when the header holds an address:
// anything else is not the client, and the peer's own address stands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { clientIp } from '../src/http/client.js';
import { parseIp } from '../../core/src/ip.js';

const req = (value) => ({
  headers: { 'cf-connecting-ip': value }, ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' },
  server: { erConfig: { CLIENT_IP_HEADER: 'cf-connecting-ip', TRUST_PROXY: '' } },
});

test('an address in the header is the client; anything else leaves the peer', () => {
  assert.equal(clientIp(req('203.0.113.7')), '203.0.113.7');
  assert.equal(clientIp(req('2001:db8::1, 198.51.100.2')), '2001:db8::1');
  for (const v of ['unknown', 'password=hunter2', '203.0.113.7:443x']) assert.equal(clientIp(req(v)), '127.0.0.1', v);
});

test('property: the caller address is always an address', () => {
  fc.assert(fc.property(fc.string({ maxLength: 60 }), (v) => {
    assert.ok(parseIp(clientIp(req(v))), v);
  }), { numRuns: 2000 });
});
