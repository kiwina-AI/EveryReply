// What counts as text is decided in one place, for every control character, and
// every reader of a file's type goes through that one place. The readers and the
// rules are found by searching the source, so a route or a second rule added
// later joins the subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { sniffType, decodeTextBytes } from '../src/util/sniff.js';
import { sourceFiles } from './helpers/source.js';

const CLASSIFIER = 'packages/server/src/util/sniff.js';
const FILES = sourceFiles();

test('every package is scanned', () => {
  assert.ok(FILES.length >= 100, `${FILES.length} source files found`);
  assert.ok(FILES.some((f) => f.path === CLASSIFIER), 'the classifier was not found');
});

test('every rule that refuses or strips a control character covers the whole control range', () => {
  // Found by search: any character class naming the first control character
  // must name the last of the second control range too. Not a cleanliness rule:
  // the answer reader replaces the three characters it uses as its own markers,
  // and the range it names is those markers and nothing else.
  const NOT_A_CONTROL_RULE = new Set([String.raw`[\u0000-\u0002]`]);
  assert.ok(/\[[^\]\n]*\\u0000[^\]\n]*\]/.test('/[\\u0000-\\u001f\\u007f-\\u009f]/'), 'the search cannot see its own specimen');
  const rules = [];
  const short = [];
  for (const { path, text } of FILES) {
    for (const m of text.matchAll(/\[[^\]\n]*\\u0000[^\]\n]*\]/g)) {
      if (NOT_A_CONTROL_RULE.has(m[0])) continue;
      rules.push(`${path}: ${m[0]}`);
      // A rule written inside a string literal carries its escapes doubled.
      const rule = new RegExp(m[0].replace(/\\\\/g, '\\'));
      for (let code = 0x80; code <= 0x9f; code++) {
        if (!rule.test(String.fromCharCode(code))) { short.push(`${path}: ${m[0]} admits U+${code.toString(16).toUpperCase()}`); break; }
      }
    }
  }
  assert.ok(rules.length >= 3, `control-character rules found: ${rules.join(' | ')}`);
  assert.deepEqual(short, [], 'a control-character rule that stops before the second control range');
});

test('every reader of a file type goes through the one classifier', () => {
  const callers = [];
  for (const { path, text } of FILES) {
    if (path === CLASSIFIER) continue;
    if (/\bsniffType\(|\bisPng\(/.test(text)) {
      assert.ok(/from '[^']*util\/sniff\.js'/.test(text), `${path} names the classifier without importing it`);
      callers.push(path);
    }
  }
  assert.ok(callers.length >= 3, `callers found: ${callers.join(', ')}`);
});

const TEXT = (s) => new TextEncoder().encode(s);

test('a file of ordinary text is read as text, with tab, line feed and carriage return', () => {
  assert.equal(sniffType(TEXT('We open at nine.\r\n\tEvery day.\n'))?.mime, 'text/plain');
  assert.equal(sniffType(TEXT('A bakery in Lyon: pain au levain, 3,50 EUR.'))?.mime, 'text/plain');
});

test('every control character other than tab, line feed and carriage return refuses the file', () => {
  const allowed = new Set([0x09, 0x0a, 0x0d]);
  const refused = [];
  for (let code = 0; code <= 0x9f; code++) {
    if (code >= 0x20 && code <= 0x7e) continue;
    const body = `We open at nine.${String.fromCharCode(code)} Every day.`;
    const out = sniffType(TEXT(body));
    if (allowed.has(code)) assert.equal(out?.mime, 'text/plain', `U+${code.toString(16).padStart(4, '0')} is allowed in text`);
    else {
      assert.equal(out, null, `U+${code.toString(16).padStart(4, '0')} was read as text`);
      refused.push(code);
    }
  }
  assert.ok(refused.length >= 60, `${refused.length} control characters refused`);
  assert.ok(refused.includes(0x85) && refused.includes(0x9f), 'the C1 range is not refused');
});

test('property: a file holding any character the rule refuses is never read as text', () => {
  const refusedCode = fc.integer({ min: 0, max: 0x9f }).filter((c) => !(c >= 0x20 && c <= 0x7e) && ![0x09, 0x0a, 0x0d].includes(c));
  fc.assert(fc.property(fc.string({ maxLength: 40 }), refusedCode, fc.string({ maxLength: 40 }), (before, code, after) => {
    const body = `${before}${String.fromCharCode(code)}${after}`;
    assert.equal(sniffType(TEXT(body)), null, JSON.stringify(body));
  }), { numRuns: 400 });
});

test('a sixteen-bit text file holding a C1 character is refused as well', () => {
  const body = 'We open at nine.\u0085 Every day.';
  const bytes = new Uint8Array(2 + body.length * 2);
  bytes[0] = 0xff; bytes[1] = 0xfe;
  for (let i = 0; i < body.length; i++) { bytes[2 + i * 2] = body.charCodeAt(i) & 0xff; bytes[3 + i * 2] = body.charCodeAt(i) >> 8; }
  assert.equal(decodeTextBytes(bytes), body);
  assert.equal(sniffType(bytes), null);
});

test('property: a file that is not UTF-8 is read as Latin-1, byte for byte, and a control byte 0x80-0x9F in it is refused', () => {
  for (let byte = 0x80; byte <= 0x9f; byte++) {
    assert.equal(sniffType(Uint8Array.from([0x41, 0xe9, byte, 0x42])), null, `byte 0x${byte.toString(16)}`);
  }
  // A lone byte 0xA0-0xFF is never UTF-8: each is read as the character of its own number.
  for (let byte = 0xa0; byte <= 0xff; byte++) {
    assert.equal(decodeTextBytes(Uint8Array.from([0x41, byte, 0x42])), `A${String.fromCharCode(byte)}B`, `byte 0x${byte.toString(16)}`);
  }
});
