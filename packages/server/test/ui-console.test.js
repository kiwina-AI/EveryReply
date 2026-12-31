// Class-wide checks over the console source (packages/server/ui), with the
// subjects found by search: the document and its CSP, the static map, the one
// request wrapper, the one base stylesheet, scope capture and placement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { consoleDocument, consoleStatic, CONSOLE_CSP, STATIC_PREFIX } from '../ui/serve.js';

const UI = new URL('../ui/', import.meta.url).pathname;

function files(dir = UI, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out); else out.push(p);
  }
  return out;
}
const browserJs = files().filter((f) => f.endsWith('.js') && !f.endsWith('serve.js'))
  .map((f) => ({ path: relative(UI, f), text: readFileSync(f, 'utf8') }));
const css = files().filter((f) => f.endsWith('.css')).map((f) => ({ path: relative(UI, f), text: readFileSync(f, 'utf8') }));

function lines(list, re, allow = () => false) {
  const out = [];
  for (const f of list) f.text.split('\n').forEach((l, i) => { if (re.test(l) && !allow(f)) out.push(`${f.path}:${i + 1}: ${l.trim()}`); });
  return out;
}

test('subjects exist', () => {
  assert.ok(browserJs.length > 10 && css.length > 2, 'console sources not found');
});

test('GET / document: CSP hash covers the one inline script, headers as contracted', () => {
  const { body, headers } = consoleDocument({ https: true });
  const inline = [...body.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(inline.length, 1);
  const hash = createHash('sha256').update(inline[0], 'utf8').digest('base64');
  assert.ok(headers['Content-Security-Policy'].includes(`'sha256-${hash}'`));
  assert.equal(headers['Content-Security-Policy'], CONSOLE_CSP);
  for (const h of ['X-Frame-Options', 'Permissions-Policy', 'Referrer-Policy', 'Cache-Control', 'Strict-Transport-Security']) assert.ok(headers[h], h);
  assert.ok(!consoleDocument().headers['Strict-Transport-Security']);
  assert.ok(body.includes(`href="${STATIC_PREFIX}/ui/base.css"`), 'base stylesheet missing from the console document');
});

test('static map serves only console files and refuses escapes', () => {
  assert.ok(consoleStatic('/ui/console/main.js'));
  assert.ok(consoleStatic('/ui/base.css'));
  assert.ok(consoleStatic('/core/src/strings-table.js') && consoleStatic('/core/strings.json'));
  assert.ok(consoleStatic('/vendor/lit-html/lit-html.js'));
  for (const v of ['/vendor/pell/pell.min.js', '/vendor/turndown/turndown.browser.es.js', '/vendor/coloris/esm/coloris.js', '/vendor/coloris/coloris.css',
    '/core/src/answer-links.js', '/core/src/escape.js']) assert.ok(consoleStatic(v), v);
  // The lit-html mount is the package's own folder: no other package's script is served under it.
  for (const bad of ['/ui/serve.js', '/ui/../serve.js', '/ui/console/../../serve.js', '/core/src/config.js', '/vendor/lit-html/package.json', '/ui/%2e%2e/x.js',
    '/vendor/lit-html/lit-html/lit-html.js', '/vendor/lit-html/pg/lib/utils.js', '/vendor/lit-html/fastify/fastify.js', '/vendor/lit-html/pell/dist/pell.min.js']) {
    assert.equal(consoleStatic(bad), null, bad);
  }
});

test('fetch is called only by the request wrapper and the strings loader', () => {
  const p = /\bfetch\s*\(/;
  assert.ok(p.test('await fetch(url)'));
  assert.deepEqual(lines(browserJs, p, (f) => f.path === 'console/lib/net.js' || f.path === 'console/lib/t.js'), []);
});

// Import attributes (a JSON module import) are not understood by every browser
// that runs ES modules: one such import anywhere in the graph leaves a blank page.
test('no module the browser loads uses an import attribute', () => {
  const attr = /\b(?:import|export)\b[^;]*?\bfrom\s*['"][^'"]+['"]\s*(?:with|assert)\s*\{|\bimport\s*\([^)]*,\s*\{\s*(?:with|assert)\b/;
  assert.ok(attr.test("import S from '../strings.json' with { type: 'json' };"), 'scan cannot see its specimen');
  assert.ok(!attr.test("import { t } from './t.js';"), 'scan refuses a plain import');
  const CORE = realpathSync(new URL('../../core/', import.meta.url).pathname);
  const spec = /^\s*(?:import|export)\b[^;]*?\bfrom\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/gm;
  const seen = new Map();
  // Imports resolve as the browser resolves them: as addresses, served by consoleStatic.
  const visit = (address) => {
    const file = consoleStatic(address)?.file;
    assert.ok(file, `a browser import must name a served path: ${address}`);
    if (seen.has(file)) return;
    const text = readFileSync(file, 'utf8');
    seen.set(file, text);
    if (address.startsWith('/vendor/')) return;
    for (const m of text.matchAll(spec)) {
      const to = m[1] ?? m[2] ?? m[3];
      const next = new URL(to, 'http://console.invalid' + address).pathname;
      if (next.endsWith('.js')) visit(next);
    }
  };
  for (const f of browserJs) visit('/ui/' + f.path);
  assert.ok([...seen.keys()].some((f) => f.startsWith(CORE)), 'no core module reached from the console');
  const bad = [...seen].filter(([f, text]) => !f.includes('node_modules') && attr.test(text)).map(([f]) => f);
  assert.deepEqual(bad, []);
});

test('[hidden] is stated once, in base.css, and nowhere per element', () => {
  assert.match(readFileSync(join(UI, 'base.css'), 'utf8'), /\[hidden\]\{display:none!important\}/);
  const p = /\[hidden\]|:not\(\[hidden\]\)/;
  assert.deepEqual(lines(css, p, (f) => f.path === 'base.css'), []);
});

test('no script reads the viewport to place anything', () => {
  const p = /\binnerHeight\b|\binnerWidth\b|visualViewport|getBoundingClientRect|offsetTop\b|clientHeight\b/;
  assert.ok(p.test('const h = innerHeight'));
  assert.deepEqual(lines(browserJs, p), []);
});

test('only the scope module reads the open site', () => {
  const p = /\bstate\.current\b|\bs\.current\s*=/;
  assert.ok(p.test('if (state.current === id)'));
  const allow = (f) => ['console/lib/site.js', 'console/lib/sites.js', 'console/lib/store.js'].includes(f.path);
  assert.deepEqual(lines(browserJs, p, allow), []);
});

test('words come through t(), not template literals', () => {
  // A text node between tags that is a bare word in a template is a literal string.
  const p = />[A-Za-z][a-z]+(?: [a-z]+)+</;
  assert.ok(p.test('<b>Hello there</b>'));
  assert.deepEqual(lines(browserJs, p), []);
});

test('answers are rendered only by the core renderer, edited only through pell', () => {
  const second = /\.replace\([^)]*\*\*|<strong>\$1|execCommand\(|contenteditable/;
  assert.ok(second.test("x.replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>')"));
  assert.deepEqual(lines(browserJs, second), []);
  const users = browserJs.filter((f) => /renderAnswerHtml\(/.test(f.text)).map((f) => f.path);
  assert.ok(users.length >= 3, 'no renderer users found');
  for (const f of browserJs.filter((x) => /renderAnswerHtml/.test(x.text))) assert.match(f.text, /from '\.\.\/lib\/answer\.js'|from '(\.\.\/)+core\/src\/answer-links\.js'/, f.path);
});

test('the document loads only this build\'s addresses, which serve the same files, and another build\'s addresses serve nothing', () => {
  const { body } = consoleDocument();
  const refs = [...body.matchAll(/(?:href="|import\(')([^"']+)/g)].map((m) => m[1]);
  assert.ok(refs.length > 5, 'no references in the document');
  for (const r of refs) {
    assert.ok(r.startsWith(STATIC_PREFIX + '/'), r);
    const hit = consoleStatic(r);
    assert.ok(hit && hit.versioned, r);
    assert.equal(hit.file, consoleStatic(r.slice(STATIC_PREFIX.length)).file);
  }
  assert.equal(consoleStatic('/v/0000000000000000/ui/console/main.js'), null);
  assert.equal(consoleStatic(STATIC_PREFIX + '/../serve.js'), null);
  assert.deepEqual(lines(browserJs, /['"`]\/(vendor|core)\//), [], 'a browser module names a vendor or core file by an absolute address');
});

test('a setting-name phrase is looked up only through the one helper that falls back to the name', () => {
  const p = /console\.setting-name\.'/;
  assert.ok(p.test("t('console.setting-name.' + n)"));
  assert.deepEqual(lines(browserJs, p, (f) => f.path === 'console/lib/setting-name.js'), []);
});

test('a package folder is found whichever file its export conditions resolve to', async () => {
  const { packageDir } = await import('../ui/serve.js');
  for (const name of ['lit-html', 'fast-check', 'pg']) {
    const d = packageDir(name);
    assert.equal(JSON.parse(readFileSync(join(d, 'package.json'), 'utf8')).name, name, d);
  }
});
