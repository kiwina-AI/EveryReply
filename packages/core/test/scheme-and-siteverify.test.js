// A scheme is judged as an address parser reads the text, leading spaces and
// control characters included; the Turnstile secret is only ever sent to
// Cloudflare's own address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { otherScheme } from '../src/scope.js';
import { verifyTurnstile } from '../src/turnstile-verify.js';
import { PROVIDER_ENDPOINTS } from '../src/provider-endpoints.js';

test('property: leading spaces and control characters never change whether text names another scheme', () => {
  const lead = fc.array(fc.oneof(fc.integer({ min: 0, max: 0x20 }), fc.integer({ min: 0x7f, max: 0x9f })).map((c) => String.fromCharCode(c)), { maxLength: 4 }).map((a) => a.join(''));
  const text = fc.oneof(fc.constantFrom('javascript:alert(1)', 'mailto:a@b.example', 'ftp://x.example', 'https://www.bakery.example', 'www.bakery.example', 'tel:+15550100'), fc.string());
  fc.assert(fc.property(lead, text, (l, s) => {
    assert.equal(otherScheme(l + s), otherScheme(s.replace(/^[\u0000-\u0020\u007f-\u009f]+/, '')), JSON.stringify(l + s));
  }));
  assert.equal(otherScheme(' javascript:alert(1)'), true);
});

test('the siteverify call goes to the provider address, whatever is passed', async () => {
  const seen = [];
  const fetch = async (u) => { seen.push(String(u)); return new Response('{"success":true}', { status: 200 }); };
  await verifyTurnstile(/** @type {any} */ ({ fetch, secret: 's', token: 't', remoteip: null, url: 'https://evil.example/v' }));
  assert.deepEqual(seen, [PROVIDER_ENDPOINTS.turnstile]);
});
