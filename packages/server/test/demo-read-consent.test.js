// A demonstration is read on no one's consent and with robots obeyed, however it is re-read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consentOf, robotsModeOf } from '../src/sites/learn.js';
import { readFileSync } from 'node:fs';

test('a demonstration is read on no consent with robots obeyed; a website owner\'s site on the website owner\'s', () => {
  const demo = { site_url: 'https://www.bakery.example/', expires_at: '2026-12-06T00:00:00Z' };
  assert.equal(consentOf(demo), 'none');
  assert.equal(robotsModeOf(demo), 'obey');
  assert.equal(consentOf({ site_url: demo.site_url }), 'owner');
});

test('no read of a stored site in the learner names the website owner\'s consent outright', () => {
  const src = readFileSync(new URL('../src/sites/learn.js', import.meta.url), 'utf8');
  assert.ok(/consentOf\(site\)/.test(src), 'the learner reads consent from the site');
  assert.deepEqual(src.match(/consent: 'owner'/g) ?? [], []);
});
