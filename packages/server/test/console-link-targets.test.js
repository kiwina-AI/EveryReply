// Every link or source address the console binds is its own path, a fixed
// address, or a stored address passed through the one http(s) check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../ui/console/', import.meta.url).pathname;
const files = [];
const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
walk(ROOT);

// Component properties whose every caller passes a path of the console's own.
const PROPS = new Set(['o.href', 'o.thumb']);
const OWN = /^(['`])\//;
const FIXED = /^'https:\/\/[^'$]*'$/;

function safe(expr, src, at) {
  const e = expr.trim();
  if (e.startsWith('safeHttpUrl(') || OWN.test(e) || PROPS.has(e)) return true;
  if (!/^[A-Za-z_$][\w$]*$/.test(e)) return false;
  const decls = [...src.slice(0, at).matchAll(new RegExp(`const ${e} = ([^;\\n]+)`, 'g'))];
  const decl = decls.at(-1);
  if (!decl) return false;
  const v = decl[1].trim();
  return v.startsWith('safeHttpUrl(') || OWN.test(v) || FIXED.test(v) || /^\w+ \? `\/[^`]*` : ''$/.test(v) || /^\w+ \? act\.file\(\w+\) : ''$/.test(v);
}

test('no console link or source binds a stored address that has not passed the http(s) check', () => {
  const found = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\b(?:href|src|action|formaction)=\$\{((?:[^{}]|\{[^{}]*\})*)\}/g)) found.push({ f, expr: m[1], ok: safe(m[1], src, m.index) });
  }
  assert.ok(found.length > 10, 'the bindings were not found');
  assert.deepEqual(found.filter((x) => !x.ok).map((x) => `${x.f.slice(ROOT.length)}: ${x.expr}`), []);
});

test('the check refuses what a stored address could carry', async () => {
  const { safeHttpUrl } = await import('../../core/src/answer-links.js');
  for (const bad of ['javascript:alert(1)', ' javascript:alert(1)', 'data:text/html,x', 'JaVaScRiPt:x', '//evil.example/x', 'https://u:p@www.bakery.example/']) assert.equal(safeHttpUrl(bad), null, bad);
  assert.equal(safeHttpUrl('https://www.bakery.example/contact'), 'https://www.bakery.example/contact');
});

test('a link the console writes into the page by script takes only an address that passed the http(s) check', () => {
  const found = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/(?:\.href = |setAttribute\('href', )([A-Za-z_$][\w$]*)/g)) found.push({ f, expr: m[1], ok: safe(m[1], src, m.index) });
  }
  assert.ok(found.length > 0, 'no scripted link was found');
  assert.deepEqual(found.filter((x) => !x.ok).map((x) => `${x.f.slice(ROOT.length)}: ${x.expr}`), []);
});
