// Every function or class a console module exports is imported by another module: nothing ships unused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const UI = fileURLToPath(new URL('../ui/', import.meta.url));
const TESTS = [fileURLToPath(new URL('./', import.meta.url)), fileURLToPath(new URL('../../widget/test/', import.meta.url))];

function* sources(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'vendor') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (name.endsWith('.js')) yield p;
  }
}

test('every function a console module exports is imported somewhere', () => {
  const files = [...sources(join(UI, 'console'))].map((p) => ({ p, text: readFileSync(p, 'utf8') }));
  const readers = [...files, ...TESTS.flatMap((d) => [...sources(d)]).map((p) => ({ p, text: readFileSync(p, 'utf8') }))];
  assert.ok(files.length > 30, 'the console sources were not found');
  const imported = new Set();
  for (const { text } of readers) {
    for (const m of text.matchAll(/(?:import\s*\{([^}]*)\}\s*from|\{([^}]*)\}\s*=\s*await\s+import\()/g)) {
      for (const part of (m[1] ?? m[2]).split(',')) { const name = part.trim().split(/\s+as\s+|\s*:\s*/)[0]; if (name) imported.add(name); }
    }
  }
  const unused = [];
  for (const { p, text } of files.filter((f) => f.p.includes(`${join('console', 'lib')}`))) {
    for (const m of text.matchAll(/^export\s+(?:async\s+)?(?:function\*?|class)\s+([A-Za-z_$][\w$]*)/gm)) {
      if (!imported.has(m[1])) unused.push(`${p.slice(UI.length)}: ${m[1]}`);
    }
  }
  assert.deepEqual(unused, []);
});
