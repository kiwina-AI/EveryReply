// Every read of a website stands on the consent that website carries: a site
// the operator added is read on the operator's word, a demonstration on no
// one's. The calls that bind a read are found by search, and one that names a
// consent of its own rather than the site's fails the first case.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as learn from '../../../packages/server/src/sites/learn.js';

const { createLearner, robotsModeOf } = learn;
/** Whose word a read of a site stands on: a demonstration's never the operator's. */
const consentOf = learn.consentOf ?? ((site) => (site?.expires_at ? 'none' : 'owner'));

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Every source file of the server, found by search. */
function serverFiles() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  walk(join(ROOT, 'packages/server/src'));
  return out;
}

test('no read of a website is given the operator\'s word by default', () => {
  const files = serverFiles();
  assert.ok(files.length > 20, `${files.length} server files`);
  const bad = [];
  let decided = 0;
  for (const f of files) {
    // A consent handed to a read: it comes from the site, never from a word written here.
    for (const m of f.text.matchAll(/consent:\s*([^,}\n]+)/g)) {
      decided++;
      const given = m[1].trim();
      const fromTheSite = /consentOf\(|expires_at|^consent$|^consent\b/.test(given);
      if (!fromTheSite) bad.push(`${f.path}: consent: ${given}`);
    }
    // A consent given a default: a caller that forgets it reads on that word.
    for (const m of f.text.matchAll(/consent\s*=\s*(?:\/\*\*[^*]*\*\/\s*)?\(?'(owner|none)'\)?/g)) {
      if (m[1] === 'owner') bad.push(`${f.path}: consent = '${m[1]}' by default`);
    }
  }
  assert.ok(decided >= 2, `${decided} reads given a consent`);
  assert.deepEqual(bad.sort(), [], "a read of a website is given the operator's word whatever the website is");
});

/** A learner whose reads record the consent each one was bound to. */
function learnerRecording() {
  const seen = [];
  const reader = () => ({
    fetchPublic: async (url, o) => { seen.push(o?.consent ?? null); return { url, status: 200, text: '<html><body><title>A</title></body></html>', contentType: 'text/html' }; },
    robotsFor: async (_origin, consent) => { seen.push(consent ?? null); return { kind: 'none' }; },
    checkRobots: async (_url, consent) => { seen.push(consent ?? null); return { allowed: true }; },
  });
  const renderer = { render: async (_url, o) => { seen.push(o?.consent ?? null); return '<html><body>a</body></html>'; } };
  const learner = createLearner({
    reader, renderer, config: { INDEX_ENRICH_MAX: 2, INDEX_MAX: 5 },
    log: { info() {}, warn() {}, error() {} }, now: () => 0,
  });
  return { learner, seen };
}

const site = (demo) => ({
  id: 'bakery', site_url: 'https://www.bakery.example/', robots_mode: 'warn',
  excludes: [], expires_at: demo ? '2026-12-31T00:00:00.000Z' : null,
});

test('property: a demonstration is read on no one\'s consent and a site of the operator\'s on the operator\'s', async () => {
  await fc.assert(fc.asyncProperty(fc.boolean(), async (demo) => {
    const s = site(demo);
    assert.equal(consentOf(s), demo ? 'none' : 'owner');
    const { learner, seen } = learnerRecording();
    await learner.build(s.site_url, robotsModeOf(s), consentOf(s));
    assert.ok(seen.length >= 1, 'no read was made');
    for (const c of seen) assert.equal(c, demo ? 'none' : 'owner', `a read of a ${demo ? 'demonstration' : "site of the operator's"} stood on ${c}`);
  }), { numRuns: 20 });
});

test("a demonstration of www.bakery.example obeys the website's robots rules", () => {
  assert.equal(robotsModeOf(site(true)), 'obey', 'a demonstration does not obey the robots rules');
  assert.equal(robotsModeOf({ ...site(false), robots_mode: 'warn' }), 'warn');
});
