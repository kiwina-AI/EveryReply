import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import fc from 'fast-check';
import { parseRobots, rulesFor, isAllowed, globMatch, normalise, sitemapHints } from '../src/robots.js';
import { createReader } from '../src/reader.js';
import { scriptedTransport, tableResolver, publicAddress, withinTime } from './helpers/net.js';

const allowed = (text, url) => isAllowed(rulesFor(parseRobots(text)).rules, url);

test('groups: consecutive agents share a group; an agent after a rule starts a new one', () => {
  const r = parseRobots('User-agent: a\nUser-agent: B\nDisallow: /x\nUser-agent: c\nDisallow: /y');
  assert.deepEqual(r.groups.map((g) => g.agents), [['a', 'b'], ['c']]);
});

test('rules before any user-agent are ignored; empty values are not rules; comments and bad lines skipped', () => {
  const t = 'Disallow: /\n# comment\nnonsense line\nUser-agent: *\nDisallow:\nAllow: \nDisallow: /p # trailing';
  assert.deepEqual(rulesFor(parseRobots(t)).rules, [{ allow: false, pattern: '/p' }]);
});

test('lines split on CR LF, lone CR and LF', () => {
  for (const nl of ['\r\n', '\r', '\n']) {
    assert.equal(allowed(['User-agent: *', 'Disallow: /a'].join(nl), 'https://www.example.com/a'), false, JSON.stringify(nl));
  }
});

test('our token wins over *; version suffix ignored; groups naming us are combined, largest delay', () => {
  const t = 'User-agent: *\nDisallow: /\n\nUser-agent: EveryReplyBot/0.1\nDisallow: /a\nCrawl-delay: 2\n\nUser-agent: everyreplybot\nDisallow: /b\nCrawl-delay: 5';
  const { rules, delay } = rulesFor(parseRobots(t));
  assert.equal(delay, 5);
  assert.equal(isAllowed(rules, 'https://www.example.com/c'), true);
  assert.equal(isAllowed(rules, 'https://www.example.com/a1'), false);
  assert.equal(isAllowed(rules, 'https://www.example.com/b'), false);
});

test('a group applies to * only when its agent list holds exactly *', () => {
  assert.equal(allowed('User-agent: *bot\nDisallow: /', 'https://www.example.com/'), true);
  assert.equal(allowed('User-agent: otherbot\nUser-agent: *\nDisallow: /', 'https://www.example.com/'), false);
});

test('longest match wins, Allow wins a tie, /robots.txt is always allowed, $ anchors', () => {
  const t = 'User-agent: *\nDisallow: /shop\nAllow: /shop/open\nDisallow: /*.pdf$\nAllow: /same\nDisallow: /same\nDisallow: /robots.txt';
  assert.equal(allowed(t, 'https://www.example.com/shop/x'), false);
  assert.equal(allowed(t, 'https://www.example.com/shop/open/1'), true);
  assert.equal(allowed(t, 'https://www.example.com/a/b.pdf'), false);
  assert.equal(allowed(t, 'https://www.example.com/a/b.pdf?x=1'), true);
  assert.equal(allowed(t, 'https://www.example.com/same'), true);
  assert.equal(allowed(t, 'https://www.example.com/robots.txt'), true);
});

test('matching sees path and query; non-ASCII and escapes are normalised on both sides', () => {
  assert.equal(allowed('User-agent: *\nDisallow: /?q=', 'https://www.example.com/?q=1'), false);
  assert.equal(allowed('User-agent: *\nDisallow: /café', 'https://www.example.com/caf%c3%a9/x'), false);
  assert.equal(allowed('User-agent: *\nDisallow: /%e2%82%ac', 'https://www.example.com/€'), false);
  assert.equal(normalise('/a%2fb\ud800'), '/a%2Fb%EF%BF%BD');
});

test('a rule with many wildcards is matched in linear time', () => {
  const pattern = '/' + 'a*'.repeat(5000) + 'b';
  const target = '/' + 'a'.repeat(20000);
  withinTime(() => globMatch(pattern, target), 200, 'many-star match');
  const text = 'User-agent: *\nDisallow: ' + '*a'.repeat(20000) + '\n';
  withinTime(() => allowed(text, 'https://www.example.com/' + 'a'.repeat(8000)), 500, 'many-star rule');
});

/** Reference matcher on small inputs: the RFC definition by brute force. */
function reference(pattern, target) {
  const anchored = pattern.endsWith('$');
  const p = anchored ? pattern.slice(0, -1) : pattern;
  const memo = new Map();
  const go = (i, j) => {
    const k = i + ',' + j;
    if (memo.has(k)) return memo.get(k);
    let r;
    if (i === p.length) r = anchored ? j === target.length : true;
    else if (p[i] === '*') r = go(i + 1, j) || (j < target.length && go(i, j + 1));
    else r = j < target.length && p[i] === target[j] && go(i + 1, j + 1);
    memo.set(k, r);
    return r;
  };
  return go(0, 0);
}

test('property: the linear matcher agrees with the reference definition', () => {
  const ch = fc.constantFrom('a', 'b', '*', '/', '$');
  fc.assert(fc.property(fc.string({ unit: ch, maxLength: 10 }), fc.string({ unit: fc.constantFrom('a', 'b', '/', '$'), maxLength: 12 }), (pat, target) => {
    assert.equal(globMatch(pat, target), reference(pat, target), `${pat} vs ${target}`);
  }), { numRuns: 5000 });
});

test('property: parsing any text never throws and yields well-formed groups', () => {
  fc.assert(fc.property(fc.string({ maxLength: 400 }), (s) => {
    const r = parseRobots(s);
    for (const g of r.groups) {
      assert.ok(Array.isArray(g.agents) && g.agents.length > 0);
      for (const rule of g.rules) assert.equal(typeof rule.pattern, 'string');
      assert.ok(g.delay === null || (Number.isFinite(g.delay) && g.delay >= 0));
    }
  }));
});

test('sitemap hints: Sitemap lines and sitemap-like Allow/Disallow paths, same origin, at most ten', () => {
  const o = 'https://www.example.com';
  const t = ['Sitemap: https://www.example.com/a.xml', 'Sitemap: https://other.example.net/b.xml',
    'Disallow: /sitemap-news.xml', 'Allow: /*sitemap*', 'Disallow: /private', 'sitemap: /rel.xml',
    ...Array.from({ length: 20 }, (_, i) => `Sitemap: /s${i}.xml`)].join('\n');
  const h = sitemapHints(t, o);
  assert.equal(h.length, 10);
  assert.deepEqual(h.slice(0, 3), ['https://www.example.com/a.xml', 'https://www.example.com/sitemap-news.xml', 'https://www.example.com/rel.xml']);
  assert.deepEqual(sitemapHints('\n'.repeat(500) + 'Sitemap: /late.xml', o), []);
});

function robotsReader(spec) {
  const pub = publicAddress();
  const { transport, calls } = scriptedTransport({ 'https://www.example.com/robots.txt': spec, 'https://www.example.com/p': '<p>page text</p>' });
  const { resolve } = tableResolver({ 'www.example.com': [pub] });
  return { reader: createReader({ transport, resolve }), calls };
}

test('robots.txt states: 2xx parsed, 404 and 401 mean no file, 429 and 5xx unreachable', async () => {
  for (const [spec, kind] of [[{ status: 200, body: 'User-agent: *\nDisallow: /p' }, 'rules'], [{ status: 404 }, 'none'],
    [{ status: 401 }, 'none'], [{ status: 403 }, 'none'], [{ status: 429 }, 'unreachable'], [{ status: 503 }, 'unreachable']]) {
    const { reader } = robotsReader(spec);
    assert.equal((await reader.robotsFor('https://www.example.com')).kind, kind, String(spec.status));
  }
});

test('obey mode: disallowed, unreachable and too-slow robots refuse the page; warn mode never asks', async () => {
  const cases = [
    [{ status: 200, body: 'User-agent: *\nDisallow: /p' }, 'ROBOTS_DISALLOWED'],
    [{ status: 500 }, 'ROBOTS_UNREACHABLE'],
    [{ status: 200, body: 'User-agent: *\nCrawl-delay: 31' }, 'CRAWL_DELAY'],
    [{ throws: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) }, 'ECONNREFUSED'],
    [{ throws: Object.assign(new Error('odd'), { code: 'EPROTO' }) }, 'ROBOTS_UNREACHABLE'],
    [{ status: 200, body: gzipSync('User-agent: *\nDisallow: /\n'.repeat(100)).subarray(0, 15) }, 'ROBOTS_UNREACHABLE'],
  ];
  for (const [spec, code] of cases) {
    const { reader, calls } = robotsReader(spec);
    await assert.rejects(reader.fetchPublic('https://www.example.com/p', { robots: 'obey' }), (e) => e.code === code, code);
    assert.ok(!calls.some((c) => c.url.endsWith('/p')), 'page never requested');
    const warn = robotsReader(spec);
    assert.equal((await warn.reader.fetchPublic('https://www.example.com/p', { robots: 'warn' })).status, 200);
    assert.ok(!warn.calls.some((c) => c.url.endsWith('robots.txt')));
  }
});

test('the reader defaults to obey mode', async () => {
  const { reader } = robotsReader({ status: 200, body: 'User-agent: *\nDisallow: /' });
  await assert.rejects(reader.fetchPublic('https://www.example.com/p'), (e) => e.code === 'ROBOTS_DISALLOWED');
});

test('robots.txt is fetched once per origin while cached', async () => {
  const { reader, calls } = robotsReader({ status: 200, body: 'User-agent: *\nAllow: /' });
  await reader.fetchPublic('https://www.example.com/p');
  await reader.fetchPublic('https://www.example.com/p');
  assert.equal(calls.filter((c) => c.url.endsWith('robots.txt')).length, 1);
});
