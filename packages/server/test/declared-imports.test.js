// Every package declares what its own source imports: a bare import in a
// package's src resolves from that package's dependencies, never only through
// another package's, found by search over every package.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { builtinModules } from 'node:module';

const PACKAGES = new URL('../../', import.meta.url).pathname;
const BARE = /(?:^|\n)\s*import[^'"\n]*from\s*'([^'./][^']*)'/g;
const files = (d, out = []) => { for (const n of readdirSync(d)) { const p = join(d, n); if (n === 'node_modules' || n === 'vendor') continue; if (statSync(p).isDirectory()) files(p, out); else if (n.endsWith('.js')) out.push(p); } return out; };

test('every bare import of a package source is declared by that package', () => {
  assert.deepEqual([...'\nimport { parse } from \'parse5\';'.matchAll(BARE)].map((m) => m[1]), ['parse5'], 'the search cannot see its own specimen');
  const undeclared = [];
  let seen = 0;
  for (const pkg of readdirSync(PACKAGES)) {
    const src = join(PACKAGES, pkg, 'src');
    const manifest = join(PACKAGES, pkg, 'package.json');
    if (!existsSync(src) || !existsSync(manifest)) continue;
    const m = JSON.parse(readFileSync(manifest, 'utf8'));
    const declared = new Set([...Object.keys(m.dependencies ?? {}), ...Object.keys(m.peerDependencies ?? {})]);
    for (const f of files(src)) {
      for (const [, spec] of readFileSync(f, 'utf8').matchAll(BARE)) {
        seen += 1;
        const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
        // A package that ships reaches a sibling by a relative path: it declares no workspace name.
        if (name.startsWith('@everyreply/') && ['core', 'server', 'widget'].includes(pkg)) { undeclared.push(`${pkg}: ${name} (${f.slice(PACKAGES.length)})`); continue; }
        if (spec.startsWith('node:') || builtinModules.includes(name) || name.startsWith('@everyreply/')) continue;
        if (!declared.has(name)) undeclared.push(`${pkg}: ${name} (${f.slice(PACKAGES.length)})`);
      }
    }
  }
  assert.ok(seen > 20, `${seen} bare imports`);
  assert.deepEqual([...new Set(undeclared)], []);
});
