// Bytes the product keeps as text are read in one place, which refuses a
// control character anywhere in the file, at any offset and of any kind. Every
// reading of bytes as text is found by searching the source, so a second
// reading added later joins the subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { sniffType, textOfBytes, decodeTextBytes } from '../src/util/sniff.js';
import { plainText } from '../src/sites/doc-extract.js';
import { sourceFiles, hits } from './helpers/source.js';

const CLASSIFIER = 'packages/server/src/util/sniff.js';
const files = sourceFiles();

// A reading of bytes as text that is not an upload the product keeps, with the
// reason it is not held to the rule: a provider's reply and a fetched page are
// read for their own parsers and never stored as a document or a caption.
const NOT_AN_UPLOAD = {
  'packages/core/src/read-capped.js': "a provider's reply or a fetched body, decoded for the parser that reads it",
  'packages/core/src/page-text.js': 'a fetched page, decoded for the page model',
};

test('every reading of bytes as text is the one reading or is named', () => {
  const readers = hits(files, /new TextDecoder\(|\.includes\(0\)|\.indexOf\(0\)/);
  assert.ok(readers.length >= 3, `readings found: ${readers.join(' | ')}`);
  const stray = [...new Set(readers.map((h) => h.split(':')[0]))].filter((p) => p !== CLASSIFIER && !(p in NOT_AN_UPLOAD));
  assert.deepEqual(stray, [], 'bytes are read as text outside the one reading');
});

test('every path that keeps an upload as text goes through the one reading', () => {
  const keepers = [...new Set(hits(files, /\bplainText\(|\btextOfBytes\(|\bsniffType\(/, (f) => f.path === CLASSIFIER).map((h) => h.split(':')[0]))];
  assert.ok(keepers.length >= 3, `paths found: ${keepers.join(', ')}`);
  for (const path of keepers) {
    const text = files.find((f) => f.path === path)?.text ?? '';
    assert.ok(/textOfBytes|sniffType|plainText/.test(text), `${path} keeps text without the one reading`);
  }
  const doc = files.find((f) => f.path === 'packages/server/src/sites/doc-extract.js')?.text ?? '';
  assert.match(doc, /textOfBytes\(/, 'the document reader has a reading of its own');
});

const clean = (n) => Buffer.from('Open Monday to Friday. '.repeat(Math.max(1, Math.ceil(n / 23))).slice(0, n));

test('property: a control character at any offset refuses the file, on every path that keeps text', () => {
  const codes = fc.integer({ min: 0, max: 0x9f }).filter((c) => !(c >= 0x20 && c <= 0x7e) && ![0x09, 0x0a, 0x0d].includes(c));
  let refused = 0;
  fc.assert(fc.property(fc.integer({ min: 0, max: 6000 }), fc.integer({ min: 0, max: 400 }), codes, (before, after, code) => {
    const body = `${clean(before)}${String.fromCharCode(code)}${clean(after)}`;
    const bytes = Buffer.from(body, 'utf8');
    assert.equal(textOfBytes(bytes), null, `the one reading kept a control character at ${before}`);
    assert.equal(plainText(bytes).ok, false, `the document reader kept a control character at ${before}`);
    assert.equal(sniffType(bytes), null, `the classifier read it as text, control character at ${before}`);
    refused += 1;
  }), { numRuns: 300 });
  assert.ok(refused >= 300, `${refused} files driven`);
});

test('property: clean text of any length is read as text by every path', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 9000 }), (n) => {
    const bytes = Buffer.from(`${clean(n)}\r\n\tEvery day.\n`);
    assert.equal(typeof textOfBytes(bytes), 'string', `clean text of ${n} characters was refused`);
    assert.equal(plainText(bytes).ok, true, `the document reader refused clean text of ${n} characters`);
    assert.equal(sniffType(bytes)?.mime, 'text/plain');
  }), { numRuns: 200 });
});

test('the document reader and the one reading agree, for text in sixteen bits as well', () => {
  const body = 'We open at nine.\u0085 Every day.';
  const utf16 = Buffer.alloc(2 + body.length * 2);
  utf16[0] = 0xff; utf16[1] = 0xfe;
  for (let i = 0; i < body.length; i++) { utf16[2 + i * 2] = body.charCodeAt(i) & 0xff; utf16[3 + i * 2] = body.charCodeAt(i) >> 8; }
  assert.equal(decodeTextBytes(utf16), body, 'the sixteen-bit text was not decoded');
  assert.equal(textOfBytes(utf16), null);
  assert.equal(plainText(utf16).ok, false, 'a sixteen-bit document with a control character was kept');
  const good = Buffer.from([0xff, 0xfe, 0x41, 0x00, 0x42, 0x00]);
  assert.equal(textOfBytes(good), 'AB');
  assert.equal(plainText(good).ok, true);
  assert.equal(plainText(good).text, 'AB');
});
