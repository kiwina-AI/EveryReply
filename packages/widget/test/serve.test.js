// What the server sends for /widget.js and /widget/frame, the headers per page
// kind, and the escaping of every value interpolated into either response.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { parseFragment, parse } from 'parse5';
import {
  widgetConfig, configLine, widgetScript, frameDocument, CONFIG_FIELDS, loadWidgetSource, bundleWidget, ENTRY_URL, textKeys,
} from '../src/index.js';
import { headersFor, PAGE_KINDS, inlineScriptHash } from '../../core/src/headers.js';
import { t, hasString } from '../../core/src/strings.js';

const HOSTILE = ['</script><script>alert(1)</script>', '</SCRIPT >', '\u2028\u2029', '<!--', '"\'`=&<>', '\\u2028', '${x}'];
const hostileString = fc.oneof(fc.constantFrom(...HOSTILE), fc.string(), fc.fullUnicodeString());

/** Evaluates the configuration line as a browser would and returns the object. */
function evalConfig(line) {
  const window = {};
  new Function('window', line)(window);
  return window.__EVERYREPLY_CFG__;
}

test('every configuration field survives any operator text, and none can end the script', () => {
  fc.assert(fc.property(fc.record(Object.fromEntries(Object.keys(CONFIG_FIELDS).map((k) => [k, hostileString]))), fc.array(hostileString, { maxLength: 5 }), (fields, menu) => {
    const cfg = widgetConfig({ ...fields, closed: true, menu });
    const line = configLine(cfg);
    assert.ok(!/<\/script/i.test(line), 'closing script tag');
    assert.ok(!/[\u2028\u2029]/.test(line), 'raw line separator');
    assert.deepEqual(evalConfig(line), cfg);
  }), { numRuns: 500 });
});

test('the configuration carries every contract field; api is always empty', () => {
  const cfg = widgetConfig({ tenant: 'abc', api: 'https://evil.example.com', menu: ['a', 3, 'b'], closed: 'yes' });
  assert.deepEqual(Object.keys(cfg), Object.keys(CONFIG_FIELDS));
  assert.equal(cfg.api, '');
  assert.equal(cfg.closed, false);
  assert.deepEqual(cfg.menu, ['a', 'b']);
  const demo = widgetConfig({ tenant: 'abc', try_key: 'k', notice: 'n', turnstile_sitekey: 'site' });
  assert.equal(demo.try_key, 'k');
  assert.equal(demo.turnstile_sitekey, '', 'a demonstration never runs the challenge');
});

test('widget.js outcomes: unknown is one newline, the two comments, else the script', async () => {
  const src = await loadWidgetSource();
  assert.equal(widgetScript('unknown').body, '\n');
  assert.equal(widgetScript('ok', undefined, src).body, '\n');
  assert.equal(widgetScript('bad-key').body, t('widget.script.unknown-demonstration') + '\n');
  assert.equal(widgetScript('off').body, t('widget.script.turned-off') + '\n');
  const ok = widgetScript('ok', widgetConfig({ tenant: 'abc' }), src);
  assert.ok(ok.body.startsWith('window.__EVERYREPLY_CFG__={'));
  assert.ok(ok.body.endsWith(src));
  for (const o of ['unknown', 'bad-key', 'off', 'ok']) {
    assert.deepEqual(widgetScript(o, widgetConfig({ tenant: 'abc' }), src).headers, headersFor('widget-script'));
  }
  assert.equal(headersFor('widget-script')['Cache-Control'], 'no-store');
});

test('the widget source parses, has no closing script tag, and substitutes nothing in itself', async () => {
  const src = await loadWidgetSource();
  assert.doesNotThrow(() => new Function(src));
  assert.ok(!/<\/script/i.test(src));
  assert.ok(!/[\u2028\u2029]/.test(src));
  assert.ok(!src.includes('__EVERYREPLY_CFG__='), 'the source never assigns its own configuration');
});

test('the source is built once and kept; a failed build is not kept', async () => {
  const a = await loadWidgetSource();
  assert.equal(await loadWidgetSource(), a);
  let reads = 0;
  const failing = async () => { reads++; throw new Error('read failed'); };
  await assert.rejects(loadWidgetSource({ fresh: true, readText: failing }));
  const again = await loadWidgetSource();
  assert.equal(again, a);
  assert.ok(reads > 0);
});

test('every word the widget shows is a key of the strings table, found in the bundled source', async () => {
  const src = await loadWidgetSource();
  const keys = textKeys(src);
  assert.ok(keys.length >= 20, 'keys found');
  for (const k of keys) assert.ok(hasString(k), k);
  const table = JSON.parse(/const __ER_TEXT__ = (\{.*\});/.exec(src)[1]);
  for (const k of keys) assert.equal(table[k], t(k));
});

test('the bundler refuses module shapes it does not understand', async () => {
  const files = {
    'https://x.example.com/a.js': "import def from './b.js';\nexport function main() {}\n",
    'https://x.example.com/c.js': "export default 1;\n",
    'https://x.example.com/d.js': "import { x } from 'pkg';\nexport function main() {}\n",
  };
  const read = async (u) => files[u];
  await assert.rejects(bundleWidget('https://x.example.com/a.js', read, t), /unsupported import/);
  await assert.rejects(bundleWidget('https://x.example.com/c.js', read, t), /unsupported export/);
  await assert.rejects(bundleWidget('https://x.example.com/d.js', read, t), /unsupported import/);
  assert.ok(ENTRY_URL.endsWith('/browser/entry.js'));
});

test('frame document: minimal, framable, values encoded', () => {
  const r = frameDocument({ tenant: 'abc_DEF-1', key: 'k'.repeat(300), preview: '1', pa: 'p'.repeat(1200) });
  const h = r.headers;
  assert.equal(h['Cache-Control'], 'no-store');
  assert.equal(h['Referrer-Policy'], 'no-referrer');
  for (const name of Object.keys(h)) assert.ok(!/^(x-frame-options|content-security-policy)$/i.test(name), name);
  assert.ok(!/frame-ancestors/i.test(JSON.stringify(h)));
  const doc = parse(r.body);
  const html = doc.childNodes.find((n) => n.nodeName === 'html');
  assert.ok(!html.attrs.length, 'no lang and no dir');
  assert.match(r.body, /<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">/);
  assert.match(r.body, /<title>Chat<\/title>/);
  assert.match(r.body, /html,body\{height:100%;margin:0;background:transparent\}/);
  const src = /<script src="([^"]+)">/.exec(r.body)[1].replace(/&#61;/g, '=').replace(/&amp;/g, '&');
  const u = new URL(src, 'https://er.example.com/widget/frame');
  assert.equal(u.pathname, '/widget.js');
  assert.equal(u.searchParams.get('frame'), '1');
  assert.equal(u.searchParams.get('key').length, 200);
  assert.equal(u.searchParams.get('pa').length, 1000);
  assert.equal(u.searchParams.get('preview'), '1');
});

test('frame document: a malformed or missing tenant is the empty Chat document', () => {
  for (const tenant of [undefined, '', 'a'.repeat(65), 'a b', 'a/b', '<x>', '../x', 'a.b']) {
    assert.equal(frameDocument({ tenant }).body, '<!doctype html><title>Chat</title>', String(tenant));
  }
});

test('frame document: hostile key and ticket stay inside the attribute', () => {
  fc.assert(fc.property(hostileString, hostileString, (key, pa) => {
    const body = frameDocument({ tenant: 'abc', key, pa }).body;
    const frag = parseFragment(body.replace(/^<!doctype html>/, ''));
    const scripts = [];
    const walk = (n) => { for (const c of n.childNodes ?? []) { if (c.tagName === 'script') scripts.push(c); walk(c); } };
    walk(frag);
    assert.equal(scripts.length, 1);
    assert.deepEqual(scripts[0].attrs.map((a) => a.name), ['src']);
    assert.equal(scripts[0].childNodes.length, 0);
  }), { numRuns: 300 });
});

test('headersFor: one set per page kind, nosniff everywhere, unknown kinds refused', async () => {
  const hash = await inlineScriptHash('console.log(1)\r\n');
  assert.equal(hash, await inlineScriptHash('console.log(1)\n'));
  for (const kind of PAGE_KINDS) {
    const h = headersFor(kind, { scriptHash: hash, widgetOrigin: 'https://er.example.com/widget.js', https: true });
    assert.equal(h['X-Content-Type-Options'], 'nosniff', kind);
    assert.equal(h['Cache-Control'], 'no-store', kind);
  }
  assert.throws(() => headersFor('nope'));
  assert.throws(() => headersFor('console', {}), /hash/);
  const c = headersFor('console', { scriptHash: hash, https: true });
  assert.equal(c['X-Frame-Options'], 'DENY');
  assert.match(c['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.equal(c['Strict-Transport-Security'], 'max-age=31536000');
  assert.equal(headersFor('console', { scriptHash: hash })['Strict-Transport-Security'], undefined);
  assert.match(headersFor('setup', { scriptHash: hash })['Content-Security-Policy'], /form-action 'none'; base-uri 'none'; frame-ancestors 'none'$/);
  assert.match(headersFor('preview-shell', { scriptHash: hash })['Content-Security-Policy'], /frame-ancestors 'self'$/);
  const site = headersFor('preview-site', { widgetOrigin: 'https://er.example.com/widget.js?x=1' })['Content-Security-Policy'];
  assert.match(site, /^sandbox allow-scripts allow-popups allow-forms;/);
  assert.ok(!/allow-same-origin|allow-popups-to-escape-sandbox/.test(site), '');
  assert.match(site, /script-src https:\/\/er\.example\.com; connect-src https:\/\/er\.example\.com;/);
});

test('the frame and the script headers are the same function on every runtime', () => {
  const src = readFileSync(new URL('../src/serve.js', import.meta.url), 'utf8');
  assert.match(src, /headersFor\('widget-frame'\)/);
  assert.match(src, /headersFor\('widget-script'\)/);
  assert.ok(!/Referrer-Policy|Cache-Control/.test(src), 'serve.js sets no header of its own');
});
