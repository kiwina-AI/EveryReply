// Pure parts of the browser code: the glyph allow-list, settings, attachment labels,
// and source scans over every browser module (found by listing the directory).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import fc from 'fast-check';
import { allStringKeys, t as coreT } from '../../core/src/strings.js';
import { parseGlyph } from '../src/browser/glyph.js';
import { chatTitle, openingText, readSettings, readBottom } from '../src/browser/settings.js';
import { truncateName, sizeLabel, typeLabel, NAME_MAX } from '../src/browser/attachment.js';
import { CHAT_ICON } from './helpers/harness.js';

globalThis.__ER_TEXT__ = Object.fromEntries(allStringKeys().map((k) => [k, coreT(k)]));
const BROWSER = new URL('../src/browser/', import.meta.url);
const SOURCES = readdirSync(BROWSER).filter((f) => f.endsWith('.js')).map((f) => ({ f, src: readFileSync(new URL(f, BROWSER), 'utf8') }));

test('glyph: the shipped icon shapes pass the allow-list', () => {
  assert.ok(parseGlyph(CHAT_ICON));
  assert.ok(parseGlyph('<circle cx="12" cy="12" r="10"/><path d="M9 9h6" stroke="#fff"/><g transform="rotate(45)"></g>') === null, 'parentheses refused');
  assert.ok(parseGlyph('<g><rect x="2" y="4" width="20" height="16" rx="2" fill="none"/></g>'));
  assert.ok(parseGlyph('<polyline points="22 6 12 13 2 6" stroke="currentColor" stroke-width="2"/>'));
});

test('glyph: anything outside the shapes and attributes is refused', () => {
  for (const bad of [
    '<image href="https://evil.example.com/x.png"/>', '<path d="M0 0" onload="alert(1)"/>', '<animate attributeName="d"/>',
    '<path d="M0 0" fill="url(#a)"/>', '<path d="M0 0" stroke="red"/>', '<path d="M0 0" style="fill:red"/>',
    '<path d="M0 0"/>text', '<script>alert(1)</script>', '<path d=\'M0 0\'/>', '<foreignObject></foreignObject>',
    '<path d="M0 0" href="x"/>', '<a href="x"><path d="M0 0"/></a>', '', 'x'.repeat(5000), '<path d="<x>"/>',
  ]) assert.equal(parseGlyph(bad), null, bad);
});

test('property: an accepted glyph holds only allowed elements and attributes', () => {
  const name = fc.constantFrom('svg', 'g', 'path', 'circle', 'image', 'script', 'a', 'use', 'rect');
  const attr = fc.constantFrom('d', 'fill', 'stroke', 'href', 'onload', 'style', 'cx', 'transform');
  const value = fc.constantFrom('M0 0', 'none', 'currentColor', '#fff', 'url(#a)', 'red', 'javascript:x', '1');
  const tag = fc.tuple(name, fc.array(fc.tuple(attr, value), { maxLength: 3 }), fc.boolean())
    .map(([n, as, self]) => `<${n}${as.map(([a, v]) => ` ${a}="${v}"`).join('')}${self ? '/' : ''}>`);
  fc.assert(fc.property(fc.array(tag, { maxLength: 6 }), (tags) => {
    const parts = parseGlyph(tags.join(''));
    if (!parts) return;
    for (const p of parts) {
      assert.ok(['svg', 'g', 'path', 'circle', 'rect'].includes(p.tag));
      for (const [a, v] of p.attrs) {
        assert.ok(!['href', 'onload', 'style'].includes(a));
        if (a === 'fill' || a === 'stroke') assert.match(v, /^(none|currentColor|#[0-9a-fA-F]{3,8})$/);
        assert.ok(!/[()]/.test(v));
      }
    }
  }), { numRuns: 2000 });
});

test('title: explicit, possessive for a Latin name, bare otherwise', () => {
  assert.equal(chatTitle('  Help desk ', 'Example Shop'), 'Help desk');
  assert.equal(chatTitle('', 'Example Shop'), "Example Shop's chatbot");
  assert.equal(chatTitle('', 'Example Glass'), "Example Glass' chatbot");
  assert.equal(chatTitle('', 'חנות לדוגמה'), 'חנות לדוגמה');
  assert.equal(chatTitle('', 'Shop 24'), 'Shop 24');
  assert.equal(chatTitle('', '   '), coreT('widget.title.default'));
  assert.equal(chatTitle(42, null), coreT('widget.title.default'));
});

test('opening: closed message when closed, else greeting, cut to 300 and 200', () => {
  assert.equal(openingText({ greeting: '' }), coreT('widget.greeting.default'));
  assert.equal(openingText({ greeting: ' Hello ' }), 'Hello');
  assert.equal(openingText({ greeting: 'x'.repeat(500) }).length, 200);
  assert.equal(openingText({ closed: true, closed_message: 'y'.repeat(500), greeting: 'g' }).length, 300);
  assert.equal(openingText({ closed: true, closed_message: '  ', greeting: 'g' }), 'g');
  assert.equal(openingText({ closed: 'true', closed_message: 'c', greeting: 'g' }), 'g');
});

test('settings: read defensively from any configuration value', () => {
  fc.assert(fc.property(fc.anything(), fc.string(), (cfg, src) => {
    const st = readSettings(cfg, src);
    assert.equal(typeof st.tenant, 'string');
    assert.ok(Array.isArray(st.menu));
  }));
  const st = readSettings({ tenant: 'abc', bubble_image: '/api/tenants/abc/bubble.png', position: 'left', menu: ['a', '', 5, 'b', 'c', 'd', 'e'] },
    'https://er.example.com/widget.js?tenant=abc&pa=t.1-x&key=' + 'k'.repeat(300));
  assert.equal(st.api, 'https://er.example.com');
  assert.equal(st.bubbleImage, 'https://er.example.com/api/tenants/abc/bubble.png');
  assert.equal(st.side, 'left');
  assert.deepEqual(st.menu, ['a', 'b', 'c', 'd', 'e'], 'the server caps the menu; the widget never re-caps');
  assert.equal(st.pa, 't.1-x');
  assert.equal(st.key.length, 200);
  for (const img of ['data:image/png;base64,x', 'https://evil.example.com/api/tenants/abc/bubble.png', '/api/tenants/other/bubble.png']) {
    assert.equal(readSettings({ tenant: 'abc', bubble_image: img }, 'https://er.example.com/widget.js').bubbleImage, '', img);
  }
  assert.equal(readSettings({ tenant: 'a b' }, 'https://er.example.com/widget.js').tenant, '');
});

test('data-bottom: an integer 0..400, else 20', () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 400 }), (n) => assert.equal(readBottom(String(n)), n)));
  for (const v of [null, '', '401', '-1', '1.5', '20px', ' 1e2', 'abc', '9999']) assert.equal(readBottom(v), 20, String(v));
});

test('attachment: names cut in the middle to 28 keeping the extension', () => {
  assert.equal(truncateName('price-list.pdf'), 'price-list.pdf');
  assert.equal(truncateName('a-very-long-file-name-for-the-price-list.pdf'), 'a-very-long-file-name-f….pdf');
  fc.assert(fc.property(fc.string({ maxLength: 80 }), fc.constantFrom('', '.pdf', '.jpeg', '.backup', '.x'), (base, ext) => {
    const name = base + ext;
    const out = truncateName(name);
    assert.ok(Array.from(out).length <= NAME_MAX);
    if (Array.from(name).length <= NAME_MAX) assert.equal(out, name);
    else if (ext && ext.length <= 7 && !base.includes('.')) assert.ok(out.endsWith(ext), `${out} keeps ${ext}`);
  }));
});

test('attachment: sizes and type tiles', () => {
  assert.equal(sizeLabel(512), '512 B');
  assert.equal(sizeLabel(48213), '47 KB');
  assert.equal(sizeLabel(5 * 1048576 + 104858), '5.1 MB');
  assert.equal(typeLabel('image/jpeg', 'a.jpg'), 'JPEG');
  assert.equal(typeLabel('application/pdf', 'a'), 'PDF');
  assert.equal(typeLabel('text/plain; charset=utf-8', 'a'), 'TXT');
  assert.equal(typeLabel('application/octet-stream', 'a.docx'), 'DOCX');
  assert.equal(typeLabel('', 'archive.backup'), 'FILE');
});

test('scan: no script reads the viewport to place anything', () => {
  for (const { f, src } of SOURCES) {
    assert.ok(!/\b(innerWidth|innerHeight|visualViewport|getBoundingClientRect|clientWidth|screen\.(width|height)|scrollY|pageYOffset)\b/.test(src), f);
  }
});

test('scan: frame messages are accepted by window identity, never by origin alone', () => {
  const handlers = SOURCES.filter(({ src }) => /addEventListener\('message'/.test(src));
  assert.ok(handlers.length >= 2, 'message handlers found');
  for (const { f, src } of handlers) {
    assert.match(src, /e\.source\s*[!=]==/, f);
    for (const m of src.matchAll(/e\.origin/g)) {
      const line = src.slice(src.lastIndexOf('\n', m.index), src.indexOf('\n', m.index));
      assert.match(line, /e\.source === win\.top/, `${f}: origin used only beside the window check`);
    }
  }
});

test('scan: the only HTML inserted is the shared renderer output', () => {
  const uses = SOURCES.flatMap(({ f, src }) => [...src.matchAll(/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write/g)].map((m) => ({ f, line: src.slice(m.index, src.indexOf('\n', m.index)) })));
  assert.equal(uses.length, 1);
  assert.equal(uses[0].f, 'panel.js');
  assert.match(uses[0].line, /innerHTML = renderAnswerHtml\(/);
});

test('scan: no style attribute from markup, no visitor storage, no visible literal', () => {
  for (const { f, src } of SOURCES) {
    assert.ok(!/setAttribute\(\s*'style'|style\s*=\s*['"`]|\.cssText\s*=/.test(src), `${f}: style attribute`);
    assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie/.test(src), `${f}: storage`);
    assert.ok(!/\.textContent\s*=\s*['"`]/.test(src), `${f}: literal text`);
    assert.ok(!/console\.(log|warn|error)\(\s*['"`]/.test(src), `${f}: literal console text`);
  }
});

test('scan: no literal menu cap in the widget', () => {
  for (const { f, src } of SOURCES) assert.ok(!/menu[^\n]*slice\(0,\s*\d/.test(src), f);
});
