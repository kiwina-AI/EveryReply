import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readFile } from 'node:fs/promises';
import { isExcluded, isTooBroad, normaliseExcludes, visibleCatalogue, searchLimitOf, unmatchedRules, decodeKeepSlash } from '../src/excludes.js';
import { inScope, baseHost, canonicalUrl, slugOf, homeUrl, stripCredentials } from '../src/scope.js';
import { t } from '../src/strings.js';

const U = 'https://www.example.com';

test('a path rule ends at a boundary: /admin is not /administration', () => {
  assert.equal(isExcluded(U + '/admin', ['/admin']), true);
  assert.equal(isExcluded(U + '/admin/users', ['/admin']), true);
  assert.equal(isExcluded(U + '/admin?x=1', ['admin']), true);
  assert.equal(isExcluded(U + '/administration', ['/admin']), false);
  assert.equal(isExcluded(U + '/blog/post', ['/blog/']), true);
});

test('trailing * is a prefix of the URL, the path or origin+path; a lone * matches nothing', () => {
  assert.equal(isExcluded(U + '/shop/item', ['/shop*']), true);
  assert.equal(isExcluded(U + '/shopping', ['/shop*']), true);
  assert.equal(isExcluded(U + '/a?x=1', [U + '/a?x*']), true);
  assert.equal(isExcluded(U + '/a', ['*']), false);
});

test('a full address rule is exact, tolerating a trailing slash', () => {
  assert.equal(isExcluded(U + '/about', [U + '/about/']), true);
  assert.equal(isExcluded(U + '/about/team', [U + '/about']), false);
  assert.equal(isExcluded(U + '/p?id=2', [U + '/p?id=2']), true);
});

test('rules are case-insensitive and see raw and decoded forms; decoding keeps %2F encoded', () => {
  assert.equal(isExcluded(U + '/%D7%A9%D7%9C%D7%95%D7%9D/x', ['/שלום']), true);
  assert.equal(isExcluded(U + '/ADMIN', ['/admin']), true);
  assert.equal(isExcluded(U + '/a%2Fb', ['/a/b']), true);
  assert.equal(isExcluded(U + '/a%2Fb', ['/a%2fb']), true);
  assert.equal(decodeKeepSlash('%E2%82%AC%2F%zz'), '€%2F%zz');
  assert.equal(isExcluded(U + '/İstanbul', ['/i̇stanbul']), true);
});

test('rules that would empty the site are refused, with the table sentence', () => {
  for (const r of ['*', '/', '/*', U, U + '/', U + '/*', U + '*', 'http://example.com']) assert.equal(isTooBroad(r), true, r);
  for (const r of ['/admin', U + '/admin', U + '/?x=1', 'admin*']) assert.equal(isTooBroad(r), false, r);
  assert.equal(t('api.error.excludes.too-broad', { rule: '/' }), '"/" would exclude the whole site. Exclude a path such as /admin instead.');
});

test('stored rules: trimmed, blanks dropped, at most 200', () => {
  assert.deepEqual(normaliseExcludes(' /a \n\n\r\n/b'), ['/a', '/b']);
  assert.equal(normaliseExcludes(Array.from({ length: 300 }, (_, i) => '/p' + i)).length, 200);
  assert.deepEqual(normaliseExcludes(null), []);
});

test('the search limit applies after ignore rules and reports what lies beyond', () => {
  const entries = Array.from({ length: 10 }, (_, i) => ({ url: `${U}/p${i}` }));
  const v = visibleCatalogue(entries, ['/p0', '/p1'], 5);
  assert.deepEqual(v.visible.map((e) => e.url), [2, 3, 4, 5, 6].map((i) => `${U}/p${i}`));
  assert.equal(v.beyond, 3);
  assert.equal(v.ignored, 2);
  const cfg = { INDEX_MAX_PAGES: 400, INDEX_MAX_STORED: 5000 };
  assert.equal(searchLimitOf(null, cfg), 400);
  assert.equal(searchLimitOf('default', cfg), 400);
  assert.equal(searchLimitOf(0, cfg), 400);
  assert.equal(searchLimitOf(5001, cfg), 400);
  assert.equal(searchLimitOf(7, cfg), 7);
  assert.deepEqual(unmatchedRules(entries, ['/p1', '/zzz']), ['/zzz']);
});

test('property: exclusion never throws and a rule always excludes its own path', () => {
  fc.assert(fc.property(fc.webPath(), fc.string({ maxLength: 40 }), (path, rule) => {
    isExcluded(U + path, [rule]);
    if (path.length > 1 && new URL(U + path).pathname === path && !path.includes('?')) assert.equal(isExcluded(U + path, [path]), true, path);
  }));
});

test('scope: subdomains in, a host that shares only the leading label out, other schemes out', () => {
  const b = baseHost('https://www.example.com/x');
  assert.equal(b, 'example.com');
  assert.equal(inScope('https://shop.example.com/', b), true);
  assert.equal(inScope('http://EXAMPLE.com/', b), true);
  assert.equal(inScope('https://example.example.net/', b), false);
  assert.equal(inScope('https://shop.example.net/', b), false);
  assert.equal(inScope('ftp://www.example.com/', b), false);
  fc.assert(fc.property(fc.domain(), (d) => {
    assert.equal(inScope(`https://${d}/`, b), d === 'example.com' || d.endsWith('.example.com') || d === 'www.example.com');
  }));
});

test('canonical address: fragment off, site host spelling, http upgraded never downgraded', () => {
  assert.equal(canonicalUrl('http://example.com/a#b', 'https://www.example.com/'), 'https://www.example.com/a');
  assert.equal(canonicalUrl('https://www.example.com/a', 'http://example.com/'), 'https://example.com/a');
  assert.equal(canonicalUrl('http://shop.example.com/a', 'https://www.example.com/'), 'http://shop.example.com/a');
});

test('slugs: decoded path, separators to spaces, 120 characters, home when empty', () => {
  assert.equal(slugOf('https://www.example.com/'), 'home');
  assert.equal(slugOf('https://www.example.com/about-us/our_team/'), 'about us our team');
  assert.equal(slugOf('https://www.example.com/%D7%A9%D7%9C%D7%95%D7%9D'), 'שלום');
  assert.equal(slugOf('https://www.example.com/%E0%A4%A'), '%E0%A4%A');
  assert.equal(slugOf('not a url'), 'home');
  assert.equal(Array.from(slugOf('https://www.example.com/' + '😀'.repeat(200))).length, 120);
});

test('home address and credentials', () => {
  assert.equal(homeUrl('https://www.example.com/'), 'https://www.example.com/');
  assert.equal(homeUrl('https://www.example.com/en/x'), 'https://www.example.com/');
  assert.equal(stripCredentials('https://user:pw@www.example.com/a'), 'https://www.example.com/a');
});

test('an encoded slash never carries an ignored page past its rule', () => {
  assert.equal(isExcluded(U + '/admin%2Fsecret', ['/admin']), true);
  assert.equal(isExcluded(U + '/admin%2f..%2fblog/post', ['/blog']), true);
  assert.equal(isExcluded(U + '/shop%2F..%2F..%2Fadmin', ['/admin']), true);
  assert.equal(isExcluded(U + '/x%2Fy', ['/blog']), false);
  assert.equal(isExcluded(U + '/administration%2Fx', ['/admin']), false);
});

test('a rule the matcher applies to every page is too broad, however it is written', () => {
  const pages = ['/', '/a', '/menu/today.html', '/a?b=c', '/~x/', '/%C3%A9t%C3%A9'];
  fc.assert(fc.property(fc.stringMatching(/^[\/*%2aAfF?:.hpstwxe]{1,8}$/), (rule) => {
    const empties = pages.every((p) => isExcluded(U + p, [rule]));
    if (empties) assert.equal(isTooBroad(rule), true, rule);
  }), { numRuns: 3000 });
  for (const r of ['/%2A', '/%2a', U + '/%2A']) assert.equal(isTooBroad(r), true, r);
});

test('the console refuses exactly the rules the server refuses', async () => {
  const src = await readFile(new URL('../../server/ui/console/screens/pages-excludes.js', import.meta.url), 'utf8');
  assert.match(src, /import \{[^}]*\bisTooBroad\b[^}]*\} from '\.\.\/\.\.\/\.\.\/core\/src\/excludes\.js'/);
  assert.doesNotMatch(src, /const \w+ = \/\^\(/, 'no second copy of the rule list');
});

test('a page address longer than any answer can link is never kept nor listed for a model', async () => {
  const { PAGE_URL_MAX } = await import('../src/scope.js');
  const { URL_MAX } = await import('../src/answer-tokens.js');
  const { catalogueLines } = await import('../src/answer-context.js');
  assert.equal(PAGE_URL_MAX, URL_MAX);
  fc.assert(fc.property(fc.integer({ min: 1, max: 6000 }), (n) => {
    const url = `${U}/${'a'.repeat(n)}`;
    const kept = canonicalUrl(url, U + '/');
    assert.equal(kept !== null, url.length <= PAGE_URL_MAX);
    const { lines } = catalogueLines([{ url, slug: 's', title: 't' }]);
    assert.equal(lines.length, url.length <= PAGE_URL_MAX ? 1 : 0);
  }), { numRuns: 300 });
});

test('property: a canonical address is never longer than a stored page address may be, whatever the rewrite adds', async () => {
  const { PAGE_URL_MAX } = await import('../src/scope.js');
  fc.assert(fc.property(fc.integer({ min: 2030, max: 2060 }), fc.constantFrom('http://example.com', 'https://example.com', 'http://www.example.com'),
    fc.constantFrom('https://www.example.com/', 'https://example.com/', 'http://example.com/'), (len, origin, site) => {
      const path = '/' + 'a'.repeat(Math.max(0, len - origin.length - 1));
      const out = canonicalUrl(origin + path, site);
      assert.ok(out === null || out.length <= PAGE_URL_MAX, String(out?.length));
    }), { numRuns: 300 });
});
