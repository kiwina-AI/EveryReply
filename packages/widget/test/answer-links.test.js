// The shared answer renderer (core/src/answer-links.js): hostile text under a time
// limit, fast-check properties over well-formed output, and fixed cases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parseFragment } from 'parse5';
import { renderAnswerHtml, safeHttpUrl, dirOf, emphasis } from '../../core/src/answer-links.js';
import { withinTime } from '../../core/test/helpers/net.js';

const LIMIT_MS = 2000;
const big = (s, n) => s.repeat(n);
export const CORPUS = [
  ['nested brackets depth 50', big('[', 50) + 'x' + big('](https://www.example.com/y)', 50)],
  ['nested images depth 50', big('![', 50) + 'x' + big('](https://www.example.com/i.png)', 50)],
  ['nested parentheses depth 50', '[x](https://www.example.com/' + big('(', 50) + 'a' + big(')', 50) + ')'],
  ['bare address parentheses depth 50', 'https://www.example.com/' + big('(', 50) + big(')', 50)],
  ['many open brackets', big('[', 200000)],
  ['bracket paren soup', big('](', 100000) + big('[x', 100000)],
  ['image soup', big('![a](', 100000)],
  ['label then long address', big('[a](https://www.example.com/' + big('x', 3000), 50)],
  ['entities', big('&amp;&lt;&#x110000;&#xD800;&#99999999999;&bogus;&', 20000)],
  ['stars', big('*a', 200000)],
  ['double stars', big('**a', 100000) + big('*', 1000)],
  ['underscores', big('__a_', 100000)],
  ['very long line', big('a', 2000000)],
  ['very long address', 'https://www.example.com/' + big('a', 2000000)],
  ['many addresses', big('https://www.example.com/a ', 50000)],
  ['list soup', big('- * 1. 1) ', 50000) + '\n' + big('- a\n1. b\n', 50000)],
  ['CRLF and lone CR', big('line one\r\nline two\rline three\n', 30000)],
  ['nul and controls', big('\u0000\u0001\u0002\u001b[31m', 50000)],
  ['lone surrogates', big('a\ud800b\udfffc', 10000)],
  ['scheme soup', big('javascript:alert(1) data:text/html,x vbscript:x mailto:a@example.com tel:1 ', 10000)],
  ['quotes and angles', big('"\'<>`=', 100000)],
];

const ALLOWED = {
  a: ['href', 'target', 'rel'], img: ['class', 'src', 'alt', 'loading'],
  b: [], i: [], u: [], ul: [], ol: [], li: [], bdi: ['dir'],
};

/** Walks parse5 output: only allowed elements and attributes, http(s) addresses, no nested links. */
function assertWellFormed(html) {
  const walk = (node, inLink) => {
    for (const c of node.childNodes ?? []) {
      if (c.nodeName === '#text' || c.nodeName === '#comment') {
        assert.notEqual(c.nodeName, '#comment', 'comment in output');
        continue;
      }
      const allowed = ALLOWED[c.tagName];
      assert.ok(allowed, `element ${c.tagName}`);
      for (const a of c.attrs) {
        assert.ok(allowed.includes(a.name), `attribute ${a.name} on ${c.tagName}`);
        if (a.name === 'href' || a.name === 'src') assert.ok(safeHttpUrl(a.value), `address ${a.value.slice(0, 60)}`);
      }
      if (c.tagName === 'a') {
        assert.ok(!inLink, 'nested link');
        assert.deepEqual(c.attrs.map((a) => a.name).sort(), ['href', 'rel', 'target']);
        assert.equal(c.attrs.find((a) => a.name === 'rel').value, 'noopener noreferrer');
        assert.equal(c.attrs.find((a) => a.name === 'target').value, '_blank');
      }
      walk(c, inLink || c.tagName === 'a');
    }
  };
  walk(parseFragment(html), false);
}

test('hostile corpus: every input within the time limit and well-formed', () => {
  for (const [name, text] of CORPUS) {
    const html = withinTime(() => renderAnswerHtml(text), LIMIT_MS, name);
    assert.equal(typeof html, 'string', name);
    if (html.length < 3_000_000) assertWellFormed(html);
  }
});

const markupChar = fc.constantFrom('[', ']', '(', ')', '!', '*', '_', '-', ' ', '\n', '1', '.', '<', '>', '"', "'", '&',
  'a', 'h', 'https://', 'http://', 'www.example.com', '/', 'javascript:', 'א', '\u0000', '\r', ')');
const markupText = fc.array(markupChar, { maxLength: 200 }).map((a) => a.join(''));

test('property: any text renders well-formed with http(s) addresses only', () => {
  fc.assert(fc.property(fc.oneof(markupText, fc.string({ maxLength: 300 }), fc.fullUnicodeString({ maxLength: 100 })), (s) => {
    assertWellFormed(renderAnswerHtml(s));
  }), { numRuns: 3000 });
});

test('property: text with no markup characters is shown exactly, escaped', () => {
  const plain = fc.stringOf(fc.constantFrom('a', 'Z', ' ', '<', '>', '"', "'", '&', ';', '#', 'א', '=', '`'), { maxLength: 200 });
  fc.assert(fc.property(plain, (s) => {
    const frag = parseFragment(renderAnswerHtml(s));
    const text = frag.childNodes.map((n) => n.value ?? '').join('');
    assert.equal(text, s);
  }), { numRuns: 2000 });
});

test('property: linear time over long markup soup', () => {
  fc.assert(fc.property(fc.array(markupChar, { minLength: 1, maxLength: 20 }), fc.integer({ min: 5000, max: 20000 }), (unit, n) => {
    const s = unit.join('').repeat(n).slice(0, 200000);
    withinTime(() => renderAnswerHtml(s), LIMIT_MS, 'soup');
  }), { numRuns: 25 });
});

test('only http and https become links or images', () => {
  for (const scheme of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'mailto:a@example.com', 'tel:123', 'ftp://example.com/']) {
    const html = renderAnswerHtml(`[x](${scheme}) ![y](${scheme}) ${scheme}`);
    assert.ok(!/<a |<img /.test(html), scheme);
  }
  assert.match(renderAnswerHtml('[Hours](https://shop.example.com/hours)'), /<a href="https:\/\/shop\.example\.com\/hours"[^>]*>Hours<\/a>/);
});

test('a bare address loses its scheme and its trailing punctuation', () => {
  const html = renderAnswerHtml('See https://shop.example.com/a_b. Or https://shop.example.com/x] now.');
  assert.match(html, /<a href="https:\/\/shop\.example\.com\/a_b"[^>]*>shop\.example\.com\/a_b<\/a>\./);
  assert.match(html, /<a href="https:\/\/shop\.example\.com\/x"[^>]*>shop\.example\.com\/x<\/a>\] now\./);
});

test('marks inside an address never break the link; marks in a label are read', () => {
  const html = renderAnswerHtml('**Bold** [a **b** c](https://shop.example.com/x_y_z*w*) https://shop.example.com/__u__/x');
  assert.match(html, /^<b>Bold<\/b> /);
  assert.match(html, /href="https:\/\/shop\.example\.com\/x_y_z\*w\*"[^>]*>a <b>b<\/b> c<\/a>/);
  assert.match(html, /href="https:\/\/shop\.example\.com\/__u__\/x"/);
});

test('an address in a label or alt text is not linked a second time', () => {
  const html = renderAnswerHtml('[https://a.example.com/](https://b.example.com/) ![https://c.example.com/](https://d.example.com/i.png)');
  assert.equal((html.match(/<a /g) || []).length, 2);
  assertWellFormed(html);
});

test('an image inside a link label stays inside the link', () => {
  const html = renderAnswerHtml('[![Shop](https://shop.example.com/i.png)](https://shop.example.com/)');
  assert.match(html, /^<a href="https:\/\/shop\.example\.com\/"[^>]*><img class="inl" src="https:\/\/shop\.example\.com\/i\.png" alt="Shop" loading="lazy"><\/a>$/);
});

test('parentheses deep in an address do not split a link', () => {
  for (let depth = 1; depth <= 5; depth++) {
    const url = 'https://shop.example.com/' + '('.repeat(depth) + 'a' + ')'.repeat(depth);
    const html = renderAnswerHtml(`[x](${url})`);
    assertWellFormed(html);
    assert.ok(!html.includes('<a') || !/\)<\/a>/.test(html), 'a parenthesis was taken into a label');
  }
  assert.match(renderAnswerHtml('[x](https://shop.example.com/a%28b%29)'), /href="https:\/\/shop\.example\.com\/a%28b%29"/);
});

test('labels and alt text are capped at 80 characters', () => {
  assert.match(renderAnswerHtml(`[${'x'.repeat(80)}](https://a.example.com/)`), /<a /);
  assert.doesNotMatch(renderAnswerHtml(`[${'x'.repeat(81)}](https://a.example.com/)`), /<a href="https:\/\/a\.example\.com\/"[^>]*>x/);
});

test('lists keep their line breaks, the shape the reference captures show', () => {
  assert.equal(renderAnswerHtml('Prices:\n\n- a\n- b\n\nEnd'), 'Prices:\n\n<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n\nEnd');
  assert.equal(renderAnswerHtml('1. a\n1) b\nx'), '<ol>\n<li>a</li>\n<li>b</li>\n</ol>\nx');
  assert.equal(renderAnswerHtml('- a\n1. b'), '<ul>\n<li>a</li>\n</ul>\n<ol>\n<li>b</li>\n</ol>');
});

test('emphasis: bold, underline, italic', () => {
  assert.equal(emphasis('**a** __b__ *c*'), '<b>a</b> <u>b</u> <i>c</i>');
});

test('direction by word count', () => {
  assert.equal(dirOf('שלום'), 'rtl');
  assert.equal(dirOf('hello'), 'ltr');
  assert.equal(dirOf('123 456 ...'), 'auto');
  assert.equal(dirOf('שלום עולם hello there world'), 'ltr');
  assert.equal(dirOf('שלום עולם hello there'), 'rtl');
  assert.equal(dirOf('مرحبا hi'), 'rtl');
  fc.assert(fc.property(fc.string(), (s) => ['rtl', 'ltr', 'auto'].includes(dirOf(s))));
});

test('a telephone number is drawn left to right inside right-to-left text, and nothing else is isolated', () => {
  assert.equal(renderAnswerHtml('התקשרו ל +44 20 7946 0644 עכשיו'), 'התקשרו ל <bdi dir="ltr">+44 20 7946 0644</bdi> עכשיו');
  assert.equal(renderAnswerHtml('Call (020) 7946 0123.'), 'Call <bdi dir="ltr">(020) 7946 0123</bdi>.');
  assert.equal(renderAnswerHtml('פתוח 10:00-18:00, 2 עד 5 אנשים'), 'פתוח 10:00-18:00, 2 עד 5 אנשים');
  assert.match(renderAnswerHtml('[020-7946-0123](https://shop.example.com/c)'), /^<a [^>]+>020-7946-0123<\/a>$/);
});

test('property: every run of seven or more digits in groups is isolated whole, and the text is unchanged', () => {
  const group = fc.stringOf(fc.constantFrom('0', '1', '5', '9'), { minLength: 1, maxLength: 4 });
  const sep = fc.constantFrom(' ', '-', '.', '');
  const phone = fc.tuple(fc.boolean(), fc.array(fc.tuple(group, sep), { minLength: 1, maxLength: 5 }), group)
    .map(([plus, parts, last]) => (plus ? '+' : '') + parts.map(([g, x]) => g + x).join('') + last);
  fc.assert(fc.property(phone, fc.constantFrom('התקשרו ', 'Call ', ''), (n, before) => {
    const html = renderAnswerHtml(`${before}${n} עכשיו`);
    const frag = parseFragment(html);
    const text = frag.childNodes.map((c) => c.value ?? c.childNodes?.map((x) => x.value).join('') ?? '').join('');
    assert.equal(text, `${before}${n} עכשיו`);
    if ((n.match(/\d/g) ?? []).length >= 7) assert.ok(html.includes(`<bdi dir="ltr">${n}</bdi>`), html);
  }), { numRuns: 1000 });
});
