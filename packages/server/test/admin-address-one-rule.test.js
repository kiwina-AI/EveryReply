// An administrator's address meets one rule whichever way it arrives: typed at
// setup or given by a single sign-on provider. Every route that writes an
// administrator's address reads it through normaliseEmail, found by search.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { identityOf } from '../src/sso/id-token.js';
import { normaliseEmail } from '../src/auth/password-rule.js';

test('property: a provider address is kept exactly when the typed rule keeps it', () => {
  fc.assert(fc.property(fc.oneof(fc.emailAddress(), fc.string({ maxLength: 300 }), fc.stringMatching(/^[a-z]{250,300}@b\.example$/)), (v) => {
    assert.equal(identityOf({ sub: 's', email: v }).email || null, normaliseEmail(v), JSON.stringify(v));
  }), { numRuns: 300 });
});

test('an address the provider marks unverified is not the administrator\'s address', () => {
  assert.equal(identityOf({ sub: 's', email: 'owner@bakery.example', email_verified: false }).email, '');
  assert.equal(identityOf({ sub: 's', email: 'owner@bakery.example', email_verified: true }).email, 'owner@bakery.example');
  assert.equal(identityOf({ sub: 's', email: 'owner@bakery.example' }).email, 'owner@bakery.example', 'a provider that sends no verification claim');
});

test('property: an address holding a control or format character is no address', () => {
  const bad = fc.constantFrom('\u0000', '\u0007', '\u001b', '\u007f', '\u0085', '\u009b', '\u200b', '\u200e', '\u202e', '\u2066', '\ufeff');
  fc.assert(fc.property(bad, fc.nat(1), (c, side) => {
    const v = side ? `own${c}er@bakery.example` : `owner@bak${c}ery.example`;
    assert.equal(normaliseEmail(v), null, JSON.stringify(v));
  }));
  assert.equal(normaliseEmail('owner@bakery.example'), 'owner@bakery.example');
});
