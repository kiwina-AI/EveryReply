// A failed Turnstile challenge is named by its own cause, from Cloudflare's
// client-side error codes: a site key fault never reads as a domain list or a
// refused request, and a timed-out challenge reads as one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faultCause, faultSentence } from '../src/turnstile-fault.js';
import { t } from '../src/strings.js';

test('each documented code names its cause', () => {
  const want = {
    110100: '1101xx', 110110: '1101xx', 400020: '1101xx', 400021: '1101xx', 400070: '1101xx',
    110200: '110200', 110500: '110500', 110510: '110510', 200100: '200100',
    110600: 'timeout', 110620: 'timeout', timeout: 'timeout',
    300010: '300-600', 600010: '300-600', 400030: '400-120', 120000: '400-120', 200500: 'other', '': 'other',
  };
  const got = Object.fromEntries(Object.keys(want).map((c) => [c, faultCause(c)]));
  assert.deepEqual(got, want);
});

test('every cause has its sentence in the strings', () => {
  for (const c of ['110100', '400020', '110200', '110500', '110510', '200100', '110600', '300010', '400030', '200500', 'unavailable']) {
    const s = faultSentence({ code: c }, t);
    assert.ok(s && !s.includes('console.chat-security'), `${c}: ${s}`);
  }
  assert.equal(faultSentence({ code: '400020' }, t), 'The site key is not valid for this website (400020)');
});
