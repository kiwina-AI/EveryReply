// Class-wide source scans. Each scan enumerates its subjects from the source and
// is proved against a planted specimen before its verdict is trusted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceFiles, hits } from './helpers/source.js';

const src = sourceFiles();
const everything = [...src, ...sourceFiles({ sub: 'test' }), ...sourceFiles({ sub: 'ui', match: /\.(js|css|html)$/ })];

function proved(pattern, specimen) {
  assert.ok(pattern.test(specimen), `scan cannot see its own specimen: ${specimen}`);
}

test('source files exist to scan', () => {
  assert.ok(src.length > 5, 'no source files found');
});

test('only the configuration reader touches process.env', () => {
  const p = /process\.env\b/;
  proved(p, 'const x = process.env.PORT');
  const allow = (f) => f.path === 'packages/server/src/main.js';
  assert.deepEqual(hits(src, p, allow), []);
});

test('no direct read of client-controlled addresses or headers outside the single readers', () => {
  const p = /\breq\.(ip|ips|hostname|host)\b|headers\.host\b|headers\[['"]host['"]\]|x-forwarded-for|headers\[['"]content-type['"]\]/i;
  proved(p, 'const a = req.ip');
  const allow = (f) => f.path === 'packages/server/src/http/client.js';
  assert.deepEqual(hits(src, p, allow), []);
});

test('every empty catch states the cause it handles', () => {
  const p = /catch\s*(\([^)]*\))?\s*\{\s*\}/;
  proved(p, 'try { a() } catch (e) {}');
  assert.deepEqual(hits(src, p), []);
});

test('frame messages are never authenticated by origin', () => {
  const p = /\.origin\s*[!=]==?\s*|[!=]==?\s*\w+\.origin\b/;
  proved(p, "if (e.origin === host) {");
  const msgFiles = src.filter((f) => /addEventListener\(\s*['"]message['"]/.test(f.text));
  assert.deepEqual(hits(msgFiles, p), []);
});

test('published text has no em or en dash in any spelling', () => {
  const p = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']|&[mn]dash;|' + '\\\\' + 'u201[34]');
  proved(p, 'a ' + String.fromCharCode(0x2014) + ' b');
  assert.deepEqual(hits(everything, p, (f) => f.path.endsWith('strings.json') || f.path.endsWith('class-source-scans.test.js')), []);
});

test('no string key is tested for with a fixed name: the table is known, the check is dead', () => {
  const p = /\bhasString\(\s*['"`][^'"`$]*['"`]\s*\)/;
  proved(p, "t(hasString('a.b') ? 'a.b' : 'c.d')");
  assert.ok(!p.test('hasString(`a.${n}.b`)'), 'scan refuses a computed key');
  assert.deepEqual(hits([...src, ...sourceFiles({ sub: 'ui' })], p), []);
});

test('no source file exceeds 400 lines', () => {
  const long = src.filter((f) => f.text.split('\n').length > 400).map((f) => f.path);
  assert.deepEqual(long, []);
});

test('no two functions share a name and a body across packages', () => {
  const defs = new Map();
  const re = /^(?:export\s+)?(?:async\s+)?function\s+(\w+)\s*\(([^)]*)\)\s*\{([\s\S]*?)^\}/gm;
  proved(new RegExp(re.source, 'm'), 'function a(b) {\n  return b;\n}');
  const dupes = [];
  for (const f of src) {
    for (const m of f.text.matchAll(re)) {
      const body = m[3].replace(/\s+/g, ' ').trim();
      if (body.length < 60) continue;
      const key = body;
      if (defs.has(key) && defs.get(key) !== f.path) dupes.push(`${m[1]} in ${f.path} and ${defs.get(key)}`);
      else defs.set(key, f.path);
    }
  }
  assert.deepEqual(dupes, []);
});


test('every published test that launches a browser is declared with browserTest', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  // A tree without a manifest publishes every test file.
  const at = new URL('../../../PUBLIC.manifest', import.meta.url);
  const manifest = existsSync(at) ? readFileSync(at, 'utf8') : '';
  const unpublished = new Set([...manifest.matchAll(/^- (\S+)$/gm)].map((m) => m[1]));
  const files = sourceFiles({ sub: 'test' }).filter((f) => /\.test\.js$/.test(f.path) && !unpublished.has(f.path));
  const p = /launchChromium\(|chromium\.launch\(/;
  proved(p, 'const b = await launchChromium();');
  const bad = files.filter((f) => p.test(f.text) && !/browserTest|browserSkipReason/.test(f.text)).map((f) => f.path);
  assert.deepEqual(bad, []);
});

test('no body reader is handed a content-encoding header: the transports decode, and only they read the header', () => {
  const header = /content-encoding['"]\s*\)|headers\[['"]content-encoding['"]\]/i;
  proved(header, "res.headers.get('content-encoding')");
  const transport = (f) => f.path === 'packages/server/src/fetch-public.js' || f.path.endsWith('/src/transport.js');
  assert.deepEqual(hits(src, header, transport), []);
  const encodingOption = /read(Capped|RobotsCapped|TextCapped)\([^)]*\bencoding\s*:/s;
  proved(encodingOption, "readCapped(res.body, { cap: 1,\n encoding: x })");
  assert.deepEqual(src.filter((f) => encodingOption.test(f.text)).map((f) => f.path), []);
});

test('a site\'s robots mode is decided only through robotsModeOf; the stores only carry the field', () => {
  const p = /\.robots_mode\b/;
  proved(p, "site.robots_mode === 'warn'");
  const carriers = (f) => f.path === 'packages/server/src/sites/learn.js' || /(^|\/)store[-/]|-store\.js$|store-rows\.js$/.test(f.path);
  assert.deepEqual(hits(src, p, carriers), []);
});

test('password and key hashing run only in hash.js, each behind a concurrency bound', () => {
  const p = /\b(?:pbkdf2|scrypt)(?:Sync)?\(/;
  proved(p, 'pbkdf2(secret, salt, 1, 32, "sha256", cb)');
  assert.deepEqual(hits(src, p, (f) => f.path === 'packages/server/src/auth/hash.js'), []);
  const hash = src.find((f) => f.path === 'packages/server/src/auth/hash.js').text;
  assert.match(hash, /pbkdf2Run\(\(\) => new Promise\(\(res, rej\) => pbkdf2\(/);
  assert.match(hash, /scryptRun\(\(\) => new Promise\(\(res, rej\) =>\s*scrypt\(/);
});

test('the console never writes to an element it looked up without checking the element is still on the page', () => {
  const ui = sourceFiles({ sub: 'ui', match: /\.js$/ });
  const p = /getElementById\([^)]*\)\)?\s*\.\s*(value|checked|textContent|innerText)\s*=(?!=)/;
  proved(p, "/** @type {HTMLInputElement} */ (document.getElementById('ts-secret')).value = '';");
  assert.deepEqual(hits(ui, p), []);
});

test('no option a console caller passes is written into markup handed to unsafeHTML', () => {
  const ui = sourceFiles({ sub: 'ui', match: /\.js$/ }).filter((f) => /unsafeHTML\(/.test(f.text));
  assert.ok(ui.length >= 1, `${ui.length} console files build raw markup`);
  // A caller option interpolated into a replacement is markup the caller wrote.
  const p = /=>\s*`[^`]*\$\{o\.\w+\}/;
  proved(p, "out.replace('<svg', () => `<svg class=\"${o.cls}\"`)");
  assert.deepEqual(hits(ui, p), []);
});
