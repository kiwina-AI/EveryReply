// Typed text that names a scheme other than http and https is refused by one
// rule, wherever an address is typed: the demonstration's address and the
// signed-in site address agree, and neither completes such text into a website.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import fc from 'fast-check';
import { otherScheme } from '../../../packages/core/src/scope.js';
import { checkSiteAddress } from '../../../packages/core/src/try/address.js';
import { siteAddress } from '../../../packages/server/src/sites/site-input.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Schemes that name no host: the text after the colon is not a website. */
const OPAQUE = ['mailto', 'tel', 'sms', 'callto', 'javascript', 'vbscript', 'data', 'blob', 'about', 'file', 'urn',
  'news', 'geo', 'magnet', 'whatsapp', 'skype', 'intent'];
/** Schemes written with two slashes: a host follows, but not of the web. */
const WITH_SLASHES = ['ftp', 'ws', 'wss', 'gopher', 'ssh', 'telnet', 'ldap', 'smb', 'chrome-extension'];

test('the demonstration refuses typed text that names another scheme', () => {
  for (const scheme of OPAQUE) {
    const text = `${scheme}:orders@bakery.example`;
    const out = checkSiteAddress(text);
    assert.equal(out.ok, false, `a demonstration was built from ${text}`);
    assert.equal(out.entered, text, 'the text typed was not carried back as it was');
  }
  for (const scheme of WITH_SLASHES) {
    const text = `${scheme}://www.bakery.example/orders`;
    assert.equal(checkSiteAddress(text).ok, false, `a demonstration was built from ${text}`);
  }
});

test('the demonstration and the signed-in site address agree on every typed text', () => {
  fc.assert(fc.property(
    fc.oneof(fc.constantFrom(...OPAQUE).map((v) => [v, ':']), fc.constantFrom(...WITH_SLASHES).map((v) => [v, '://'])),
    fc.constantFrom('www.bakery.example', 'orders@bakery.example', '+442079460123', 'text/html,<b>x</b>'),
    fc.constantFrom((v) => v, (v) => v.toUpperCase(), (v) => `  ${v}  `),
    ([scheme, sep], rest, spell) => {
      const text = spell(`${scheme}${sep}${rest}`);
      const demo = checkSiteAddress(text);
      const signedIn = siteAddress(text);
      assert.equal(demo.ok, false, `a demonstration was built from ${text}`);
      assert.equal(signedIn.ok, false, `a site was added from ${text}`);
    },
  ), { numRuns: 300 });
});

test("a bakery's own address is still accepted by both", () => {
  for (const text of ['https://www.bakery.example/', 'www.bakery.example', 'http://www.bakery.example/orders', 'bakery.example']) {
    assert.equal(checkSiteAddress(text).ok, true, `the demonstration accepts ${text}`);
    assert.equal(siteAddress(text).ok, true, `a site is added from ${text}`);
  }
});

test('a host with a port and a user name with a password are not schemes', () => {
  assert.equal(otherScheme('localhost:3000'), false, 'a host with a port was read as another scheme');
  assert.equal(otherScheme('user:pw@www.bakery.example'), false, 'a user name with a password was read as another scheme');
  assert.equal(otherScheme('mailto:orders@bakery.example'), true, 'a mail address names another scheme');
});

test('every place that accepts a typed address uses the one rule', () => {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  for (const pkg of ['core', 'server']) walk(join(ROOT, 'packages', pkg, 'src'));
  // A module that judges a scheme of typed text: it names the schemes itself, or it uses the one rule.
  // The preview's attribute allow-list judges a scheme in markup it is cleaning, not text somebody typed.
  const MARKUP_CLEANING = new Set(['packages/server/src/preview/attributes.js']);
  const bad = out.filter((m) => /mailto|vbscript|\bOPAQUE_SCHEME\b/.test(m.text) && !/otherScheme/.test(m.text)
    && !m.path.endsWith('scope.js') && !MARKUP_CLEANING.has(m.path))
    .map((m) => `${m.path}: a scheme is judged by a rule of its own`);
  assert.deepEqual(bad, [], 'a typed scheme is judged by a second rule');
  const users = out.filter((m) => /otherScheme\(/.test(m.text) && !m.path.endsWith('scope.js'));
  assert.ok(users.length >= 2, `${users.length} places use the one rule`);
});
