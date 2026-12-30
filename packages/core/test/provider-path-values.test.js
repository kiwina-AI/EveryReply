// Every value put into the path of an outbound provider request is held to one
// path segment, so no setting can move the request to another path of the API.
// Request addresses are found by searching the source, and every adapter is
// driven, so a provider or an address added later joins the subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import fc from 'fast-check';
import { ADAPTERS, accountSegment, modelPath } from '../src/llm-providers.js';
import { renderCredentials } from '../src/render.js';

const SRC = new URL('../src/', import.meta.url);
const FILES = readdirSync(SRC).filter((n) => n.endsWith('.js'));
const PROVIDERS_SOURCE = readFileSync(new URL('../src/llm-providers.js', import.meta.url), 'utf8');

// The rules that hold a value to one path segment. A value put into a request
// path goes through one of these, or is named below with the rule that holds it
// before it gets there.
const SEGMENT_RULES = ['accountSegment', 'modelPath', 'encodeURIComponent'];

// A value put into a request path without a rule at the path, with the rule
// that holds it earlier: the renderer's credentials are refused unless the
// account identifier is one segment of letters and digits, which the case
// "the renderer refuses an account identifier that is not one path segment"
// below proves.
const HELD_EARLIER = {
  'creds.account': 'renderCredentials refuses an account identifier that is not one segment of letters and digits',
};

/** Every value interpolated into a path of a provider request address, by search. */
function pathValues() {
  const found = [];
  for (const name of FILES) {
    const text = readFileSync(new URL(name, SRC), 'utf8');
    for (const lit of text.match(/`[^`]*`/g) ?? []) {
      if (!/PROVIDER_ENDPOINTS|baseUrl/.test(lit)) continue;
      for (const m of lit.matchAll(/\/\$\{([^}]+)\}/g)) found.push({ file: name, value: m[1].trim(), literal: lit });
    }
  }
  return found;
}

test('every value put into a provider request path goes through a segment rule or is named', () => {
  const values = pathValues();
  assert.ok(values.length >= 2, `request path values found: ${values.map((v) => v.value).join(', ')}`);
  for (const v of values) {
    const ruled = SEGMENT_RULES.some((r) => v.value.startsWith(`${r}(`));
    assert.ok(ruled || v.value in HELD_EARLIER, `${v.file}: ${v.value} goes into a request path with no segment rule`);
  }
});

test('every adapter the product can call is driven by this case', () => {
  const driven = [...new Set([...PROVIDERS_SOURCE.matchAll(/^export async function (call\w+)/gm)].map((m) => m[1]))];
  assert.ok(driven.length >= 3, `adapters found: ${driven.join(', ')}`);
  for (const [provider, fn] of Object.entries(ADAPTERS)) {
    assert.ok(typeof fn === 'function', provider);
    assert.ok(driven.includes(fn.name), `${provider} is served by ${fn.name}, which this case does not drive`);
  }
});

const BASE = 'https://api.provider.example/v1';
const HOSTILE = ['..', '../..', '%2e%2e', 'a/../b', '.', 'a/b', 'x'.repeat(200), '', ' ', 'a?b', 'a#b'];

/** The addresses the adapters ask for, for one hostile account identifier and model name. */
async function asked(account, model) {
  const urls = [];
  const fetch = async (url) => { urls.push(String(url)); throw new Error('the case answers nothing'); };
  for (const fn of Object.values(ADAPTERS)) {
    const target = { baseUrl: BASE, account, model, key: 'k'.repeat(20) };
    try { await fn(fetch, target, { system: 's', user: 'u' }, new AbortController().signal); } catch { /* the case answers nothing, which every adapter treats as an outage */ }
  }
  return urls;
}

test('no account identifier and no model name moves a request off the path the product asks for', async () => {
  // The shape of each adapter's address comes from the adapter itself, driven
  // twice with ordinary values: a segment that is the same both times is the
  // product's own, and a hostile value may never change it or remove it.
  const first = await asked('abcdef', 'alpha');
  const second = await asked('ghijkl', 'beta');
  assert.equal(first.length, second.length);
  const shapes = first.map((raw, i) => {
    const a = new URL(raw).pathname.split('/');
    const b = new URL(second[i]).pathname.split('/');
    assert.equal(a.length, b.length, `${raw} and ${second[i]} differ in shape`);
    const fixed = a.map((seg, j) => (seg === b[j] ? seg : null));
    return { count: a.length, fixed, last: fixed.reduce((at, seg, j) => (seg !== null ? j : at), 0) };
  });
  assert.ok(shapes.some((s) => s.fixed.includes('accounts')), 'no adapter asks for a path holding an account identifier');
  let seen = 0;
  for (const account of HOSTILE) {
    for (const model of HOSTILE) {
      const urls = await asked(account, model);
      assert.equal(urls.length, shapes.length, `asked ${urls.length} addresses for account ${JSON.stringify(account)}`);
      urls.forEach((raw, i) => {
        seen += 1;
        const u = new URL(raw);
        const segs = u.pathname.split('/');
        assert.equal(u.origin, new URL(BASE).origin, raw);
        // A model name may hold slashes by design, which adds segments after
        // the product's last own segment; nothing may change the path up to it.
        assert.ok(segs.length > shapes[i].last, `${raw} is shorter than the path the product asks for`);
        shapes[i].fixed.forEach((fixed, j) => {
          if (fixed !== null) assert.equal(segs[j], fixed, `${raw} changed the product's own segment ${JSON.stringify(fixed)} at place ${j}`);
        });
        for (const seg of segs) {
          const plain = decodeURIComponent(seg);
          assert.ok(plain !== '.' && plain !== '..', `${raw} holds the segment ${JSON.stringify(plain)}`);
        }
      });
    }
  }
  assert.ok(seen >= HOSTILE.length * shapes.length, `${seen} addresses measured`);
});

test('a well-formed account identifier and model name reach the provider path whole', async () => {
  const urls = await asked('0123abcdEF', 'org/model-1.5');
  const cloudflare = urls.find((u) => u.includes('/accounts/'));
  assert.ok(cloudflare, `no account path asked for: ${urls.join(' ')}`);
  assert.ok(cloudflare.endsWith('/accounts/0123abcdEF/ai/run/org/model-1.5'), cloudflare);
});

test('the renderer refuses an account identifier that is not one path segment', () => {
  const token = 't'.repeat(20);
  for (const account of HOSTILE) {
    assert.equal(renderCredentials({ CF_ACCOUNT_ID: account, CF_API_TOKEN: token }), null, JSON.stringify(account));
  }
  const good = renderCredentials({ CF_ACCOUNT_ID: '0123abcdEF', CF_API_TOKEN: token });
  assert.deepEqual(good, { account: '0123abcdEF', token });
  fc.assert(fc.property(fc.string({ minLength: 1, maxLength: 80 }), (s) => {
    const held = renderCredentials({ CF_ACCOUNT_ID: s, CF_API_TOKEN: token });
    if (/^[A-Za-z0-9]{1,64}$/.test(s.trim())) return;
    assert.equal(held, null, JSON.stringify(s));
  }), { numRuns: 400 });
});

test('the segment rules answer one segment or nothing', () => {
  for (const account of HOSTILE) {
    const out = accountSegment(account);
    assert.ok(out === '' || /^[A-Za-z0-9]{1,64}$/.test(out), `${JSON.stringify(account)} gave ${JSON.stringify(out)}`);
  }
  for (const model of HOSTILE) {
    for (const seg of modelPath(model).split('/')) assert.ok(seg !== '.' && seg !== '..', `${JSON.stringify(model)} gave a dot segment`);
  }
});
