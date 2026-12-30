// Ignore rules hold on every path that reads or offers a page: no address whose
// path, served by a server that decodes %2F, falls under a rule is ever read,
// picked, linked or stored. The paths are found by searching the source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isExcluded, visibleCatalogue } from '../src/excludes.js';
import { enrichCatalogue } from '../src/enrich.js';
import { pickedPages, linkList } from '../src/answer-context.js';
import { buildCatalogue } from '../src/catalogue.js';

const U = 'https://www.example.com';
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Every source file under packages/<pkg>/src. */
function sources() {
  const out = [];
  const walk = (d) => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      if (n.name === 'node_modules') continue;
      const p = join(d, n.name);
      if (n.isDirectory()) walk(p); else if (n.name.endsWith('.js')) out.push({ path: p.slice(ROOT.length), text: readFileSync(p, 'utf8') });
    }
  };
  for (const pkg of readdirSync(ROOT)) { try { walk(join(ROOT, pkg, 'src')); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e; } }
  return out;
}

const segment = fc.stringMatching(/^[a-z]{1,8}$/);
/** A rule path and an address that reaches it through encoded slashes and dot segments. */
const hidden = fc.record({ rule: segment, decoy: segment, tail: segment, form: fc.integer({ min: 0, max: 2 }) }).map(({ rule, decoy, tail, form }) => ({
  rule: '/' + rule,
  url: [`${U}/${rule}%2F${tail}`, `${U}/${decoy}%2f..%2f${rule}/${tail}`, `${U}/${decoy}%2F..%2F${rule}%2F${tail}`][form],
}));

test('every module that applies ignore rules decides through the one rule matcher', () => {
  const users = sources().filter((f) => /\bexcludes\b/.test(f.text) && /from '[^']*excludes\.js'/.test(f.text));
  assert.ok(users.length >= 5, 'modules applying ignore rules found by search');
  for (const f of sources()) {
    if (f.path.endsWith('core/src/excludes.js')) continue;
    assert.ok(!/function\s+(isExcluded|ruleMatches)\b/.test(f.text), `${f.path} keeps its own rule matcher`);
  }
});

test('property: an address hidden behind encoded slashes is never read, picked, linked or stored', async () => {
  await fc.assert(fc.asyncProperty(hidden, async ({ rule, url }) => {
    const rules = [rule];
    assert.equal(isExcluded(url, rules), true, url);
    const entries = [{ url, slug: 's', title: '' }, { url: U + '/open', slug: 'open', title: '' }];
    const read = [];
    await enrichCatalogue(entries, { readPage: async (u) => { read.push(u); return { model: { title: 't', text: 'words here' } }; }, max: 10, excludes: rules });
    assert.deepEqual(read, [U + '/open'], 'enrichment');
    assert.deepEqual(visibleCatalogue(entries, rules, 10).visible.map((e) => e.url), [U + '/open'], 'question-time catalogue');
    assert.deepEqual(pickedPages([url], new Map([[url, url]]), rules), [], 'picked pages');
    assert.deepEqual(linkList([{ url, text: 'x' }], [[{ url, label: 'y' }]], rules).urls, [], 'link list');
    const catalogue = await buildCatalogue({
      siteUrl: U + '/', maxStored: 50, robotsMode: 'warn', excludes: rules, robotsFor: async () => null,
      read: async (u) => (u.endsWith('.xml') ? { status: 404, text: '', url: u } : { status: 200, text: `<a href="${url}">x</a>`, url: u }),
    });
    assert.ok(!catalogue.entries.some((e) => e.url === url), 'catalogue');
  }), { numRuns: 100 });
});
