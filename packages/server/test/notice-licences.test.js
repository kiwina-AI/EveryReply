// Every third-party work named in NOTICE reaches a recipient with its licence
// text: a package installed as a dependency carries its own licence file, and
// any other work copied into the tree ships its licence text beside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT } from './helpers/source.js';

function notices() {
  const lines = readFileSync(join(ROOT, 'NOTICE'), 'utf8').split('\n').filter((l) => /^- /.test(l));
  return lines.map((l) => {
    const m = /^- (.+?) \(([^)]+)\)/.exec(l);
    assert.ok(m, `NOTICE line not understood: ${l}`);
    const names = m[1].split(',').map((x) => x.trim());
    return { line: l, title: names[0].split(' ')[0], pkg: names[names.length - 1].toLowerCase(), licence: m[2] };
  });
}

function dependencies() {
  const out = new Set();
  for (const p of readdirSync(join(ROOT, 'packages'))) {
    const file = join(ROOT, 'packages', p, 'package.json');
    if (existsSync(file)) for (const d of Object.keys(JSON.parse(readFileSync(file, 'utf8')).dependencies ?? {})) out.add(d);
  }
  return out;
}

function licenceFiles(dir = join(ROOT, 'packages'), out = []) {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n.startsWith('.')) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) licenceFiles(p, out);
    else if (/licen[cs]e/i.test(n)) out.push({ path: relative(ROOT, p), text: readFileSync(p, 'utf8') });
  }
  return out;
}

test('every work named in NOTICE ships with its licence text', () => {
  const works = notices();
  assert.ok(works.length > 0, 'no third-party work found in NOTICE');
  const deps = dependencies();
  const copies = licenceFiles();
  const missing = [];
  for (const w of works) {
    if (deps.has(w.pkg)) {
      const dir = join(ROOT, 'node_modules', w.pkg);
      if (!readdirSync(dir).some((n) => /^licen[cs]e/i.test(n))) missing.push(`${w.pkg}: installed without a licence file`);
      continue;
    }
    const id = w.licence.split('-')[0];
    if (!copies.some((f) => f.text.includes(w.title) && f.text.includes(id))) missing.push(`${w.line}: no licence text in the tree`);
  }
  assert.deepEqual(missing, []);
});
