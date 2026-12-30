// A read made for a site stays inside that site on every hop. The readers are
// found by searching the product's own source for the one reading function, so
// a reader added later fails this case until it passes the site's scope or its
// reason is recorded here. The rule is then driven with every set of options
// the readers pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createReader } from '../src/reader.js';
import { baseHost } from '../src/scope.js';
import { scriptedTransport, tableResolver, publicAddress } from './helpers/net.js';

const ROOT = new URL('../../', import.meta.url).pathname;

/** Every product source file, found by walking the packages. */
function sourceFiles() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) { if (name !== 'node_modules') walk(p); } else if (name.endsWith('.js')) out.push(p);
    }
  };
  for (const pkg of readdirSync(ROOT)) {
    const src = join(ROOT, pkg, 'src');
    try { if (statSync(src).isDirectory()) walk(src); } catch { /* a package without source */ }
  }
  return out;
}

// A reader that passes no scope, with the reason it has none. Every other
// reader must pass the site's scope.
const WITHOUT_A_SCOPE = {
  'try/src/wiring.js': 'the caller\'s own options are passed through, and the caller binds the scope',
  'worker/src/proof/routes.js': 'the address read is the one the operator typed, which is the scope itself',
};

/**
 * Every call of the reading function in one file, with the whole argument list,
 * found by balancing brackets rather than by a window, and never the function's
 * own definition or a type that describes it.
 * @param {string} text
 */
function callsIn(text) {
  const out = [];
  for (const m of text.matchAll(/fetchPublic\s*\(/g)) {
    const before = text.slice(Math.max(0, m.index - 20), m.index);
    if (/function\s+$/.test(before)) continue;
    let depth = 0;
    let i = m.index + m[0].length - 1;
    for (; i < text.length; i++) {
      const c = text[i];
      if (c === '(' || c === '[' || c === '{') depth += 1;
      else if (c === ')' || c === ']' || c === '}') { depth -= 1; if (depth === 0) break; }
    }
    out.push(text.slice(m.index + m[0].length, i).replace(/\s+/g, ' ').trim());
  }
  return out;
}

const SITE = 'http://www.example.com/';
const AWAY = 'http://www.other.example/page';
// A subdomain of the site's own registered name, which the scope covers by
// definition: the base host or any subdomain of it.
const SIBLING = 'http://blog.example.com/page';
const PUB = publicAddress(0);
const PUB2 = publicAddress(1);

function readerOf(routes) {
  const { transport, calls } = scriptedTransport(routes);
  const { resolve } = tableResolver({ 'www.example.com': [PUB], 'example.com': [PUB], 'www.other.example': [PUB2], 'blog.example.com': [PUB2] });
  return { reader: createReader({ transport, resolve, config: {} }), calls };
}

/** The option sets the readers pass, taken from the product's own source. */
function optionSets() {
  const sets = [];
  for (const file of sourceFiles()) {
    const text = readFileSync(file, 'utf8');
    for (const call of callsIn(text)) {
      if (!/\bscope\b/.test(call)) continue;
      const robots = /robots:\s*'(\w+)'/.exec(call)?.[1] ?? null;
      const consent = /consent:\s*'(\w+)'/.exec(call)?.[1] ?? null;
      const lane = /lane:\s*'(\w+)'/.exec(call)?.[1] ?? null;
      sets.push({ file: file.slice(ROOT.length), robots, consent, lane, call });
    }
  }
  return sets;
}

test('every read made for a site passes that site\'s scope', () => {
  const readers = [];
  for (const file of sourceFiles()) {
    const text = readFileSync(file, 'utf8');
    for (const call of callsIn(text)) {
      const where = file.slice(ROOT.length);
      readers.push({ where, scoped: /^url, o$/.test(call) || /\bscope\b/.test(call) });
    }
  }
  assert.ok(readers.length >= 5, `${readers.length} readers found`);
  const unscoped = [...new Set(readers.filter((r) => !r.scoped).map((r) => r.where))];
  const unexplained = unscoped.filter((w) => !Object.keys(WITHOUT_A_SCOPE).some((k) => w.endsWith(k)));
  assert.deepEqual(unexplained, [], 'a read is made for a site without passing that site\'s scope');
});

test('the renderer is only ever given an address a scoped read returned', () => {
  const callers = [];
  for (const file of sourceFiles()) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/await render\(([^)]*)\)/g)) callers.push({ where: file.slice(ROOT.length), arg: m[1].trim() });
  }
  assert.ok(callers.length >= 1, 'no call of the renderer was found');
  const wrong = callers.filter((c) => c.arg !== 'r.url' && c.arg !== 'url, plan.timeoutMs');
  assert.deepEqual(wrong, [], 'the renderer is given an address a scoped read did not return');
});

test('every set of options a reader passes is driven here', () => {
  const sets = optionSets();
  assert.ok(sets.length >= 3, `${JSON.stringify(sets.map((s) => s.file))}`);
  const kinds = new Set(sets.map((s) => `${s.consent}/${s.robots}/${s.lane}`));
  assert.ok(kinds.size >= 2, `${JSON.stringify([...kinds])}`);
});

test('a read inside the site is served, for every set of options a reader passes', async () => {
  // Without this, a refusal below could be the site's own address being refused.
  const sets = optionSets();
  const scope = baseHost(SITE);
  assert.ok(scope && typeof scope === 'string', `the scope of ${SITE} is ${JSON.stringify(scope)}`);
  for (const set of sets) {
    const o = { scope, consent: set.consent ?? 'none', robots: set.robots ?? 'warn', lane: set.lane ?? 'visitor' };
    const { reader, calls } = readerOf({
      [`${SITE}in`]: 'the page inside the site',
      [`${SITE}robots.txt`]: 'User-agent: *\nAllow: /\n',
    });
    const r = await reader.fetchPublic(`${SITE}in`, o);
    assert.match(r.text, /inside the site/, `${set.file}: the site's own page was not served`);
    assert.ok(calls.length >= 1, `${set.file}: no connection was made`);
  }
});

test('a hop to a subdomain of the site is served: the scope is the base host or a subdomain of it', async () => {
  const scope = baseHost(SITE);
  const { reader } = readerOf({
    [`${SITE}in`]: { status: 302, headers: { location: SIBLING } },
    [SIBLING]: 'the page on the subdomain',
    [`${SITE}robots.txt`]: 'User-agent: *\nAllow: /\n',
    'http://blog.example.com/robots.txt': 'User-agent: *\nAllow: /\n',
  });
  const r = await reader.fetchPublic(`${SITE}in`, { scope, consent: 'none', robots: 'warn', lane: 'visitor' });
  assert.match(r.text, /on the subdomain/, 'a subdomain of the site was refused');
});

test('a hop out of the site is refused, at the first address and at a later hop', async () => {
  const sets = optionSets();
  const scope = baseHost(SITE);
  const refusals = [];
  for (const set of sets) {
    const o = { scope, consent: set.consent ?? 'none', robots: set.robots ?? 'warn', lane: set.lane ?? 'visitor' };
    // The first address itself outside the site.
    {
      const { reader, calls } = readerOf({ [AWAY]: 'away' });
      await assert.rejects(() => reader.fetchPublic(AWAY, o), (e) => e.code === 'OUT_OF_SCOPE',
        `${set.file}: a first address outside the site was read`);
      refusals.push(`${set.file}:first`);
      assert.equal(calls.length, 0, `${set.file}: a connection was made to an address outside the site`);
    }
    // In the site, then redirected out of it.
    {
      const { reader } = readerOf({
        [`${SITE}in`]: { status: 302, headers: { location: AWAY } },
        [AWAY]: 'away',
        [`${SITE}robots.txt`]: 'User-agent: *\nAllow: /\n',
        'http://www.other.example/robots.txt': 'User-agent: *\nAllow: /\n',
      });
      await assert.rejects(() => reader.fetchPublic(`${SITE}in`, o), (e) => e.code === 'OUT_OF_SCOPE',
        `${set.file}: a redirect out of the site was followed`);
      refusals.push(`${set.file}:hop`);
    }
  }
  assert.ok(refusals.length >= 6, `${refusals.length} refusals`);
});
