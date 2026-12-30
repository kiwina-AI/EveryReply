// Every reader of a typed website address refuses another scheme by the one rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { siteAddress } from '../src/sites/site-input.js';
import { checkSiteAddress } from '../../core/src/try/address.js';

const OPAQUE = ['mailto', 'tel', 'sms', 'javascript', 'data', 'file', 'urn', 'geo', 'whatsapp'];

test('a scheme that names no host is refused, never read as a website', () => {
  fc.assert(fc.property(fc.constantFrom(...OPAQUE), fc.stringMatching(/^[a-z]{1,8}@[a-z]{1,8}\.(com|org)$/),
    (scheme, rest) => {
      const typed = `${scheme}:${rest}`;
      assert.equal(siteAddress(typed).ok, false, typed);
      assert.equal(checkSiteAddress(typed).ok, false, typed);
    }));
});

test('a plain host, a host with http(s) and a user name with a password are still read', () => {
  for (const typed of ['www.bakery.example', 'https://www.bakery.example/menu', 'user:pw@www.bakery.example']) {
    assert.equal(siteAddress(typed).ok, true, typed);
    assert.equal(checkSiteAddress(typed).ok, true, typed);
  }
});
