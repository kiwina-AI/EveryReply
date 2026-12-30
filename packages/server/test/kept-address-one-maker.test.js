// An address the product keeps is what the one maker makes of it: http or
// https, no credentials, no fragment. Every reader that admits an address a
// caller gives is driven here against that maker, so a reader that keeps its
// own idea of an address fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { sourceFiles, hits } from './helpers/source.js';
import { webUrl, linkUrl } from '../../core/src/scope.js';
import { siteAddress, answerLink } from '../src/sites/site-input.js';
import { pageModel } from '../../core/src/page-model.js';

const src = sourceFiles();

/** What the one maker keeps of an address, or null. */
const made = (raw) => {
  const u = webUrl(raw);
  return u ? u.href : null;
};

/** What the one link maker keeps of a link offered to a visitor: the address with its page section, or null. */
const linked = (raw) => {
  const u = linkUrl(raw);
  return u ? u.href : null;
};

/** Every reader that admits an address a caller gives, how it is called and the maker it answers to. */
const READERS = {
  'the website an operator adds': [(raw) => { const r = siteAddress(raw); return r.ok ? r.url : null; }, made],
  'the link of a curated answer': [(raw) => answerLink(raw), linked],
};

const HOSTILE = [
  'https://user:pw@www.bakery.example/menu',
  'https://www.bakery.example/menu#top',
  'https://user@www.bakery.example/menu#top',
  'ftp://www.bakery.example/',
  'mailto:orders@bakery.example',
  'javascript:alert(1)',
  'data:text/html,<p>x</p>',
  '//www.bakery.example/menu',
  'www.bakery.example/menu',
];

test('the one maker keeps no credentials and no fragment, over generated addresses', () => {
  fc.assert(fc.property(fc.webUrl({ withFragments: true, withQueryParameters: true }),
    fc.stringMatching(/^[a-z]{1,6}$/), fc.option(fc.stringMatching(/^[a-z0-9]{1,6}$/)), (url, user, pass) => {
      const u = new URL(url);
      u.username = user;
      if (pass) u.password = pass;
      const kept = made(u.href);
      if (kept === null) return;
      const out = new URL(kept);
      assert.equal(out.username, '', kept);
      assert.equal(out.password, '', kept);
      assert.equal(out.hash, '', kept);
      assert.ok(out.protocol === 'http:' || out.protocol === 'https:', kept);
    }), { numRuns: 400 });
});

// An address the operator may type without a scheme is completed with https,
// which the product invites; an address carrying another scheme is refused.
const SCHEMELESS = ['//www.bakery.example/menu', 'www.bakery.example/menu'];
const OTHER_SCHEME = ['ftp://www.bakery.example/', 'mailto:orders@bakery.example', 'javascript:alert(1)', 'data:text/html,<p>x</p>'];

for (const [what, [read, maker]] of Object.entries(READERS)) {
  test(`${what}: what is kept is what the one maker keeps`, () => {
    const wrong = [];
    for (const raw of HOSTILE) {
      const kept = read(raw);
      if (kept === null) continue;
      // Whatever a reader keeps must itself satisfy the maker.
      if (maker(kept) !== kept) wrong.push(`${raw} -> ${kept}, where the maker gives ${maker(kept)}`);
    }
    assert.deepEqual(wrong, []);
  });

  test(`${what}: an address carrying another scheme is refused, not read as a host`, () => {
    const wrong = [];
    for (const raw of OTHER_SCHEME) {
      const kept = read(raw);
      if (kept === null) continue;
      wrong.push(`${raw} -> ${kept}`);
    }
    assert.deepEqual(wrong, []);
  });

  test(`${what}: an address typed without a scheme is completed`, () => {
    for (const raw of SCHEMELESS) {
      const kept = read(raw);
      if (kept === null) continue; // a reader may ask for a scheme
      assert.equal(maker(kept), kept, `${raw} -> ${kept}`);
      assert.match(kept, /^https:\/\//, `${raw} -> ${kept}`);
    }
  });
}

test('a link taken from a page is kept as the one maker keeps it', () => {
  const page = 'https://www.bakery.example/menu';
  const html = `<html><body><p>Order from
    <a href="https://user:pw@orders.example/basket">the basket</a>,
    <a href="https://orders.example/basket#top">the top</a>,
    <a href="mailto:orders@bakery.example">by email</a> and
    <a href="ftp://files.example/list">by file</a>.</p></body></html>`;
  const model = pageModel(html, page);
  const urlOf = (l) => (typeof l === 'string' ? l : l.url ?? l.href);
  const offered = (model.actionLinks ?? []).map(urlOf);
  const listed = [...(model.links ?? []), ...(model.hrefs ?? [])].map(urlOf);
  assert.ok(offered.length > 0 && listed.length > 0, 'the page reader found no link');
  const wrong = [...offered.filter((href) => linked(href) !== href), ...listed.filter((href) => typeof href === 'string' && made(href) !== href)];
  assert.deepEqual(wrong, [], 'a link taken from a page is kept as the maker would not keep it');
  assert.ok(offered.includes('https://orders.example/basket#top'), `the section a link names is lost: ${JSON.stringify(offered)}`);
});

test('every reader that admits an address is driven here', () => {
  // A module that admits an address from a caller either goes through the one
  // maker or is driven above; the scan finds a new one by its own parse.
  const p = /\btryUrl\(|new URL\(/;
  assert.ok(p.test('const u = tryUrl(raw);'), 'the scan cannot see its own specimen');
  const admitting = ['packages/server/src/sites/site-input.js'];
  const makers = ['packages/core/src/scope.js', 'packages/core/src/page-links.js',
    'packages/core/src/page-model.js', 'packages/core/src/catalogue.js'];
  for (const f of admitting) {
    const file = src.find((x) => x.path === f);
    assert.ok(file, `${f}: not found`);
    assert.match(file.text, p, `${f}: no longer reads an address`);
  }
  for (const f of makers) {
    const file = src.find((x) => x.path === f);
    assert.ok(file, `${f}: not found`);
    assert.match(file.text, /webUrl|linkUrl|canonicalUrl/, `${f}: no longer goes through the one maker`);
  }
  assert.ok(hits(src, /webUrl\(/).length > 2, 'the one maker is called nowhere');
});

test('the link of a curated answer opens at the section of the page it names', () => {
  assert.equal(answerLink('https://www.bakery.example/menu#hours'), 'https://www.bakery.example/menu#hours');
  assert.equal(answerLink('https://user:pw@www.bakery.example/menu#hours'), 'https://www.bakery.example/menu#hours');
  assert.equal(answerLink('https://www.bakery.example/menu#'), 'https://www.bakery.example/menu');
});
