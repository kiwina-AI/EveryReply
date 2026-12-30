// Every maker of an address in the product drops the parts an address the
// product keeps may never carry: a user name, a password and a fragment. The
// makers are found by searching the module's exports and driving each one, so a
// maker added later joins the subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import * as scope from '../src/scope.js';

const SOURCE = readFileSync(new URL('../src/scope.js', import.meta.url), 'utf8');
const SITE = 'https://www.bakery.example/';

/** Every exported function of the address module, by search rather than by name. */
const EXPORTS = [...new Set([...SOURCE.matchAll(/^export function (\w+)/gm)].map((m) => m[1]))].sort();

// Not makers of an address the product keeps, with the reason each is not:
// the parser answers whatever parses, and the stripper removes credentials and
// nothing else. Every other export that answers an address is a maker.
const NOT_MAKERS = {
  tryUrl: 'the parser: it answers any address that parses, which is what the makers are built on',
  stripCredentials: 'it removes a user name and a password and changes nothing else',
  comparableHost: 'it answers a host, not an address',
};

// Makers of a link a visitor is offered: held to every rule above but the
// fragment, which names the section of the page the link opens at.
const SECTION_KEEPERS = {
  linkUrl: 'a link to #contact opens at the contact section',
};

/** Whether a value is an address, as text or as a URL. */
function addressOf(v) {
  if (v instanceof URL) return v.href;
  if (typeof v !== 'string') return null;
  try { const u = new URL(v); return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null; } catch { return null; }
}

/** The exports that answer an address when given one. */
function makers() {
  const found = [];
  for (const name of EXPORTS) {
    const fn = scope[name];
    if (typeof fn !== 'function') continue;
    let out;
    try { out = fn('https://user:pw@www.bakery.example/menu?ref=mail#top', SITE); } catch { continue; }
    if (addressOf(out) && !Object.prototype.hasOwnProperty.call(NOT_MAKERS, name)) found.push(name);
  }
  return found;
}

test('the makers of an address are found by search, and there are several', () => {
  assert.ok(EXPORTS.length >= 8, `${JSON.stringify(EXPORTS)}`);
  const m = makers();
  assert.ok(m.length >= 3, `the makers found are ${JSON.stringify(m)}`);
  // Every export that answers an address is either a maker or named with its reason.
  const answering = EXPORTS.filter((n) => {
    try { return Boolean(addressOf(scope[n]('https://www.bakery.example/menu', SITE))); } catch { return false; }
  });
  const unaccounted = answering.filter((n) => !m.includes(n) && !Object.prototype.hasOwnProperty.call(NOT_MAKERS, n));
  assert.deepEqual(unaccounted, [], 'an export answers an address and is neither driven as a maker nor named with its reason');
});

test('no maker of an address answers one carrying a user name, a password or a fragment', () => {
  const m = makers();
  const parts = fc.record({
    user: fc.constantFrom('', 'user', 'user:pw'),
    host: fc.constantFrom('www.bakery.example', 'BAKERY.example', 'www.bakery.example:8443'),
    path: fc.constantFrom('/', '/menu', '/menu/../admin', '/caf%C3%A9'),
    query: fc.constantFrom('', '?ref=mail', '?a=1&b=2'),
    frag: fc.constantFrom('', '#top', '#a b'),
  });
  fc.assert(fc.property(parts, fc.constantFrom('http', 'https'), (p, sch) => {
    const href = `${sch}://${p.user ? `${p.user}@` : ''}${p.host}${p.path}${p.query}${p.frag}`;
    for (const name of m) {
      let out;
      try { out = scope[name](href, SITE); } catch { continue; }
      const made = addressOf(out);
      if (!made) continue;
      const u = new URL(made);
      assert.equal(u.username, '', `${name}: a user name is kept in ${made}`);
      assert.equal(u.password, '', `${name}: a password is kept in ${made}`);
      if (!Object.prototype.hasOwnProperty.call(SECTION_KEEPERS, name)) assert.equal(u.hash, '', `${name}: a fragment is kept in ${made}`);
      assert.ok(!made.includes('@'), `${name}: ${made} carries a credential separator`);
    }
  }), { numRuns: 400 });
});

test('the home address of a site is the root, whatever the site address carries', () => {
  const sites = fc.record({
    path: fc.constantFrom('/', '/shop', '/shop/index.html'),
    query: fc.constantFrom('', '?ref=mail'),
    frag: fc.constantFrom('', '#top'),
  });
  fc.assert(fc.property(sites, (p) => {
    const site = `https://www.bakery.example${p.path}${p.query}${p.frag}`;
    const home = scope.homeUrl(site);
    assert.equal(home, 'https://www.bakery.example/', `the home address of ${site} is ${home}`);
  }), { numRuns: 100 });
});

test('a maker given an address outside the web answers nothing, never a made-up address', () => {
  const m = makers();
  const made = [];
  for (const href of ['ftp://www.bakery.example/', 'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'mailto:a@b.example']) {
    for (const name of m) {
      let out;
      try { out = scope[name](href, SITE); } catch { continue; }
      if (out === null || out === undefined || out === '') continue;
      made.push(`${name}: ${href} became ${out instanceof URL ? out.href : JSON.stringify(out)}`);
    }
  }
  assert.deepEqual(made, [], 'a maker answered an address for something the product does not serve');
});
