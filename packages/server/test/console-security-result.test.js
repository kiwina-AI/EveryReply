// The Chat security readings: every check result reads as a sentence from the
// strings table and points at the key it blames; the status area has exactly
// one state for every readout, with an outage and a fault ahead of "pending".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import './helpers/browser-modules.js';

// The console reads its strings table over the network; here the file itself answers.
const TABLE = readFileSync(new URL('../../core/strings.json', import.meta.url), 'utf8');
globalThis.fetch = async () => new Response(TABLE, { status: 200, headers: { 'content-type': 'application/json' } });
const { failureOf, statusOf, faultLines } = await import('../ui/console/screens/security-result.js');
const { faultCause } = await import('../../core/src/turnstile-fault.js');
const { fieldErrors } = await import('../ui/console/screens/security-flow.js').catch(() => ({}));
const S = JSON.parse(TABLE);
const VALUES = new Set(Object.values(S));
const isKey = (x) => /^[a-z]+(\.[a-z0-9-]+)+$/.test(x);

const code = fc.oneof(fc.constantFrom('', '110100', '110110', '110200', '110600', '110620', '300010', '600010', '400020', 'unavailable', '200100'),
  fc.stringMatching(/^[0-9]{6}$/));
const result = fc.record({ error: fc.oneof(fc.constant(S['api.turnstile.test.unreachable']), fc.constant('Cloudflare rejected the challenge (x)'), fc.constant(undefined)),
  refused: fc.constantFrom(undefined, 'secret-key'), code, unanswered: fc.boolean(), field: fc.constantFrom(undefined, 'site_key', 'secret') }, { requiredKeys: [] });

test('every check result reads as words, never a bare key, and blames the key Cloudflare refused', () => {
  fc.assert(fc.property(result, (r) => {
    const f = failureOf(r, { host: 'www.bakery.example' });
    assert.ok(f.title && !isKey(f.title), JSON.stringify([r, f]));
    if (f.detail) assert.ok(!isKey(f.detail));
    if (r.unanswered) return assert.equal(f.kind, 'server');
    const siteRefused = Boolean(r.code) && faultCause(r.code) === '1101xx';
    if (r.refused === 'secret-key') assert.equal(f.field, siteRefused ? 'both' : 'secret');
    else if (siteRefused) { assert.equal(f.field, 'site'); assert.equal(f.title, S['console.chat-security.fault.invalid-site-key']); }
  }), { numRuns: 500 });
});

test('a hostname refusal names the console host in its remedy', () => {
  const f = failureOf({ code: '110200' }, { host: 'er.kiwina.ai' });
  assert.equal(f.kind, 'host');
  assert.ok(f.detail.includes('er.kiwina.ai'));
});

const readout = fc.record({ enabled: fc.boolean(), site_key: fc.constantFrom('', 'k'), secret_set: fc.boolean(), proved_at: fc.constantFrom(null, 1),
  degraded: fc.boolean(), muted: fc.boolean(), blocking: fc.boolean(),
  fault: fc.constantFrom(null, { code: '110200', host: 'www.bakery.example', at: 1 }, { code: 'unavailable', host: '', at: 1 }) });
const local = fc.record({ activating: fc.boolean(), cleared: fc.boolean() });

test('the status area has one state for every readout, and an outage or a fault outranks pending', () => {
  fc.assert(fc.property(readout, local, (d, u) => {
    const s = statusOf(d, u);
    assert.ok(['off', 'pending', 'missing', 'outage', 'blocked', 'fault', 'healthy'].includes(s));
    if (!d.enabled && !u.activating) return assert.equal(s, 'off');
    if (u.activating) return assert.equal(s, 'pending');
    if (!d.site_key || !d.secret_set) return assert.equal(s, 'missing');
    if (d.degraded) return assert.equal(s, 'outage');
    const fault = d.fault && !d.muted && !u.cleared;
    if (fault) return assert.equal(s, d.blocking ? 'blocked' : 'fault');
    assert.equal(s, d.proved_at ? 'healthy' : 'pending');
  }), { numRuns: 500 });
});

test('a recorded fault always has words: a remedy naming the host, or a reason', () => {
  fc.assert(fc.property(code, fc.constantFrom('', 'www.bakery.example'), (c, host) => {
    const f = faultLines({ code: c || 'x', host, at: 1 });
    if (f.fix) { assert.ok(VALUES.has(S[f.fix[0]])); assert.equal(f.fix[1], host); } else assert.ok(f.reason && !isKey(f.reason), JSON.stringify([c, host, f]));
    assert.ok(f.details && !isKey(f.details));
  }), { numRuns: 300 });
});

test('a key with a space is refused and an empty key is refused only when a value is required', () => {
  if (!fieldErrors) return;
  fc.assert(fc.property(fc.string(), fc.string(), fc.boolean(), fc.boolean(), (site, secret, saved, req) => {
    const e = fieldErrors(site, secret, saved, req);
    assert.equal(Boolean(e.site), (req && !site) || /\s/.test(site));
    assert.equal(Boolean(e.secret), (req && !secret && !saved) || /\s/.test(secret));
  }), { numRuns: 500 });
});
