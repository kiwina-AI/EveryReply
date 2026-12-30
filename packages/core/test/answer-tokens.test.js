// The link check against the renderer: whatever the model writes, the checked
// answer rendered to HTML links only to allowed addresses, and checking the
// checked answer again changes nothing. One reader decides where links and
// addresses begin and end, for the check and the renderer alike.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { parseFragment } from 'parse5';
import { checkLinks } from '../src/answer-linkcheck.js';
import { renderAnswerHtml, safeHttpUrl } from '../src/answer-links.js';
import { encodeAddress, tokenize } from '../src/answer-tokens.js';
import { deliverAnswer } from '../src/answer.js';

const PAGE = 'https://www.bakery.example/contact';
const BOOK = 'https://book.example.com/r/AbCdEfGhIjKlMnOpQrStUvWx';
const MENU = 'https://www.bakery.example/menu_(2024)';
const DOT = 'https://www.bakery.example/hours.';
const ALLOWED = [PAGE, BOOK, MENU, DOT];
const HREFS = new Set(ALLOWED.map((a) => safeHttpUrl(encodeAddress(a))));

/** Every href and src of the rendered HTML. @param {string} html */
function addressesIn(html) {
  const found = [];
  const walk = (node) => {
    for (const c of node.childNodes ?? []) {
      for (const a of c.attrs ?? []) if (a.name === 'href' || a.name === 'src') found.push(a.value);
      walk(c);
    }
  };
  walk(parseFragment(html));
  return found;
}

/** The property for one answer: only allowed addresses, and a fixpoint. @param {string} text @param {string[]} allowed */
function holds(text, allowed = ALLOWED) {
  const hrefs = new Set(allowed.map((a) => safeHttpUrl(encodeAddress(a))));
  const checked = checkLinks(text, allowed).text;
  for (const href of addressesIn(renderAnswerHtml(checked))) assert.ok(hrefs.has(href), `${JSON.stringify(text)} -> ${JSON.stringify(checked)} links ${href}`);
  assert.equal(checkLinks(checked, allowed).text, checked, `not a fixpoint: ${JSON.stringify(text)}`);
  return checked;
}

test('a refused link label that runs into the next text is checked as an address', () => {
  assert.equal(holds(`[${PAGE}](*)#`), PAGE);
  assert.equal(holds(`[${PAGE}](*).evil.example.net`), '');
  assert.equal(holds(`[${PAGE}](*)@evil.example.net/x`), '');
  assert.equal(holds(`${PAGE}@evil.example.net/x`), '');
  for (const text of [`[a](${PAGE})x[${PAGE}](*)evil`, `${PAGE}[x](*)evil`, `[[](evil)![a](${PAGE})](https://evil.example.net)`,
    `[![a](${PAGE})](${BOOK})`, `[![a](https://evil.example.net/i.png)](${PAGE})`, `h[x](*)ttps://evil.example.net`,
    `[${PAGE.slice(0, 20)}](*)${PAGE.slice(20)}.evil`, `${MENU}.`, `${DOT}`, `[d](${DOT})`, 'https://evil.example.net\u0000x', `${PAGE}\u0000.evil.example.net`]) holds(text);
});

test('the recorded property counterexample is delivered without an outside link', () => {
  const base = { grounds: '', citable: [PAGE], source: PAGE, found: true, notFound: 'NOT FOUND', cutOff: null };
  const r = fc.check(fc.property(fc.array(fc.oneof(fc.string(), fc.constantFrom('[', ']', '(', ')', 'https://', 'evil.example.net', PAGE, ' ')), { maxLength: 40 }), (parts) => {
    const d = deliverAnswer(parts.join(''), { ...base, allowed: [PAGE, BOOK] });
    return addressesIn(renderAnswerHtml(d.answer)).every((h) => HREFS.has(h));
  }), { numRuns: 300, seed: 1550671436, path: '230:6:4:8:19:26:24:23:23:22' });
  assert.equal(r.failed, false);
  holds(`[${PAGE}](*)#`, [PAGE, BOOK]);
});

const near = (u) => fc.tuple(fc.nat(u.length), fc.constantFrom('', 'x', '.', '#', '@', '/')).map(([i, c]) => u.slice(0, i) + c + u.slice(i + 1));
const address = fc.oneof(fc.constantFrom(...ALLOWED, 'https://evil.example.net', 'http://www.bakery.example', 'www.bakery.example/contact',
  'javascript:alert(1)', '*', ''), near(PAGE), near(MENU));
const fragment = fc.oneof(
  { weight: 4, arbitrary: address },
  { weight: 3, arbitrary: fc.constantFrom('[', ']', '(', ')', '](', '![', '[!', '!', '.', ',', ':', ';', '?', '*', '_', '@', '#', '%28', '%29',
    ' ', '\n', '\r', '\t', '\u0000', '-', '1. ', '- ', 'https://', 'http://', 'h', 'ttps://', 'evil', '.evil.example.net', '@evil.example.net/x', 'a') },
  { weight: 2, arbitrary: fc.tuple(fc.boolean(), fc.oneof(address, fc.string({ maxLength: 6 })), address).map(([img, label, target]) => `${img ? '!' : ''}[${label}](${target})`) },
  { weight: 1, arbitrary: fc.string({ maxLength: 6 }) },
);
const answer = fc.array(fragment, { maxLength: 30 }).map((a) => a.join(''));

test('property: a checked answer renders links to allowed addresses only', () => {
  fc.assert(fc.property(answer, (text) => { holds(text); }), { numRuns: 3000 });
});

test('property: checking a checked answer changes nothing', () => {
  fc.assert(fc.property(answer, fc.subarray(ALLOWED), (text, allowed) => {
    const once = checkLinks(text, allowed);
    const twice = checkLinks(once.text, allowed);
    assert.equal(twice.text, once.text);
    assert.equal(twice.dropped, 0);
  }), { numRuns: 3000 });
});

test('property: tokens cover the text exactly, in order', () => {
  fc.assert(fc.property(fc.oneof(answer, fc.string({ maxLength: 200 })), (s) => {
    let at = 0;
    for (const t of tokenize(s)) { assert.equal(t.start, at); assert.ok(t.end > t.start); at = t.end; }
    assert.equal(at, s.length);
  }), { numRuns: 2000 });
});

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'node_modules' || name === 'test' || name.startsWith('.')) continue;
    if (statSync(p).isDirectory()) sources(p, out);
    else if (name.endsWith('.js')) out.push(p);
  }
  return out;
}

test('only the token reader defines where a link or an address begins and ends', () => {
  const reader = /\bfunction\s+(urlEnd|read(Link|Address|Bare|Bracket|Image|Label|Target|ParenUrl)\w*)\s*\(/;
  const stopSet = /\[\\s"'<>/;
  const files = sources(ROOT).filter((p) => /answer-|bundle|panel/.test(p) || /from '[^']*answer-(tokens|links|linkcheck)\.js'/.test(readFileSync(p, 'utf8')));
  assert.ok(files.some((p) => p.endsWith('answer-links.js')) && files.some((p) => p.endsWith('answer-linkcheck.js')));
  for (const p of files) {
    if (p.endsWith(join('core', 'src', 'answer-tokens.js'))) continue;
    const src = readFileSync(p, 'utf8');
    assert.doesNotMatch(src, reader, relative(ROOT, p));
    assert.doesNotMatch(src, stopSet, relative(ROOT, p));
  }
  assert.match(readFileSync(join(ROOT, 'core', 'src', 'answer-tokens.js'), 'utf8'), reader);
});

test('property: every control character, in either control range, ends a bare address and is encoded in a kept one', () => {
  const control = fc.oneof(fc.integer({ min: 0x03, max: 0x1f }), fc.integer({ min: 0x7f, max: 0x9f })).map((c) => String.fromCharCode(c));
  fc.assert(fc.property(control, (c) => {
    const bare = tokenize(`See https://bakery.example/menu${c}more today`).find((x) => x.kind === 'bare');
    assert.equal(bare?.url, 'https://bakery.example/menu', JSON.stringify(c));
    assert.ok(!encodeAddress(`https://bakery.example/a${c}b`).includes(c), JSON.stringify(c));
  }));
});

test('property: an address written by the link check reads back as the address it was, every character past ASCII as its UTF-8 bytes', () => {
  const ENCODED = [...Array(0x10000).keys()].map((c) => String.fromCharCode(c)).filter((ch) => /[\s\u0080-\u009f]/.test(ch) && ch.charCodeAt(0) > 0x7f);
  assert.ok(ENCODED.includes(' ') && ENCODED.includes('\u0085') && ENCODED.includes(' '), 'the characters past ASCII the check encodes');
  fc.assert(fc.property(fc.constantFrom(...ENCODED), fc.stringMatching(/^[a-z]{0,6}$/), (ch, tail) => {
    const url = `https://www.bakery.example/menu${ch}${tail}`;
    const out = encodeAddress(url);
    assert.equal(decodeURIComponent(out), url, JSON.stringify(out));
    assert.equal(out, `https://www.bakery.example/menu${encodeURIComponent(ch)}${tail}`);
  }));
});
