// Every address the link check keeps in an answer, the renderer makes a link of: an allowed
// address whose encoded form is longer than the renderer takes is removed whole, never left as text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { checkLinks } from '../src/answer-linkcheck.js';
import { safeHttpUrl } from '../src/answer-links.js';
import { tokenize, URL_MAX } from '../src/answer-tokens.js';

const BASE = 'https://www.bakery.example/';

test('property: every address left in a checked answer is one the renderer links', () => {
  fc.assert(fc.property(
    fc.integer({ min: URL_MAX - 80, max: URL_MAX - BASE.length }),
    fc.integer({ min: 0, max: 40 }),
    (len, parens) => {
      const body = '('.repeat(Math.floor(parens / 2)) + 'a'.repeat(Math.max(0, len - parens)) + ')'.repeat(Math.ceil(parens / 2));
      const url = BASE + body;
      const out = checkLinks(`See ${url} for the menu.`, [url]).text;
      const linked = new Set();
      for (const tok of tokenize(out)) {
        const u = tok.kind === 'bare' ? tok.url : tok.kind === 'link' ? tok.target : null;
        if (u && safeHttpUrl(u)) linked.add(tok.kind === 'bare' ? tok.start : tok.targetAt);
      }
      for (let at = out.indexOf(BASE); at >= 0; at = out.indexOf(BASE, at + 1)) {
        assert.ok(linked.has(at), `an address at ${at} of ${url.length} characters is left unlinked`);
      }
      // A removed address leaves nothing of itself behind.
      if (!out.includes(BASE)) assert.ok(!/a{10}|%2[89]/.test(out), `a part of a removed address is left: ${out.slice(0, 60)}`);
    }), { numRuns: 300 });
});
