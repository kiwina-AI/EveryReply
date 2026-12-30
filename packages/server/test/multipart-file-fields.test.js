// Every upload route receives a file's name and declared type through the one
// parser: whatever a form sends, the name has no control characters and a bounded
// length, the type is a type/subtype pair or nothing, and a part's headers are bounded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parseMultipart } from '../src/http/multipart.js';

const form = (disposition, type, head = '') => Buffer.from(
  `--b\r\nContent-Disposition: form-data; name="file"; ${disposition}\r\n${type === null ? '' : `Content-Type: ${type}\r\n`}${head}\r\nhello\r\n--b--\r\n`, 'utf8');

test('property: a file name and declared type reach a route bounded and clean', () => {
  fc.assert(fc.property(fc.string({ maxLength: 2000, unit: 'binary' }), fc.string({ maxLength: 300, unit: 'binary' }), (name, type) => {
    const enc = encodeURIComponent(name.replace(/[\ud800-\udfff]/g, ''));
    const p = parseMultipart(form(`filename*=UTF-8''${enc}`, type.replace(/[\r\n]/g, '')), { maxFileBytes: 1000 });
    if (!p.ok || !p.file) return;
    assert.ok(Array.from(p.file.name).length <= 255, `name of ${p.file.name.length}`);
    assert.doesNotMatch(p.file.name, /[\u0000-\u001f\u007f-\u009f]/);
    assert.ok(p.file.declared === '' || /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(p.file.declared), p.file.declared);
  }), { numRuns: 300 });
});

test('a part whose headers run past 8 KiB is not a form', () => {
  const p = parseMultipart(form('filename="a.txt"', 'text/plain', `X-Pad: ${'a'.repeat(9000)}\r\n`), { maxFileBytes: 1000 });
  assert.equal(p.ok, false);
});

test('property: every stored file name makes a download header, whatever was sent', async () => {
  const { storedFilename } = await import('../../core/src/answer-upload.js');
  const { contentDisposition } = await import('../src/sites/files.js');
  fc.assert(fc.property(fc.string({ maxLength: 200, unit: 'binary' }), fc.string({ maxLength: 200, unit: fc.integer({ min: 0xd800, max: 0xdfff }).map((c) => String.fromCharCode(c)) }), (name, halves) => {
    for (const n of [name, halves, `${'a'.repeat(79)}\u{1F600}`, name + halves]) {
      const stored = storedFilename(n, 'txt');
      for (const kind of ['inline', 'attachment']) assert.doesNotThrow(() => contentDisposition(kind, stored), JSON.stringify(n));
      assert.doesNotThrow(() => contentDisposition('attachment', n));
    }
  }), { numRuns: 300 });
});

test('a document is read as text only when no part of it carries a control character', async () => {
  const { plainText } = await import('../src/sites/doc-extract.js');
  assert.equal(plainText(Buffer.from('Open Monday to Friday.\n')).ok, true);
  const late = Buffer.concat([Buffer.from('a'.repeat(5000)), Buffer.from([0x00, 0x01, 0x02])]);
  assert.equal(plainText(late).ok, false, 'a control byte past the first kilobyte');
  assert.equal(plainText(Buffer.from('a'.repeat(3000) + '\u0085x')).ok, false, 'a C1 control');
});

test('transport padding after a delimiter is read as the standard allows: the same parts come out', () => {
  const pad = fc.stringMatching(/^[ \t]{0,4}$/);
  fc.assert(fc.property(fc.array(pad, { minLength: 4, maxLength: 4 }), (pads) => {
    const B = 'XyZboundary123';
    const make = (p) => Buffer.from(`--${B}${p[0]}\r\nContent-Disposition: form-data; name="session_id"\r\n\r\nabc\r\n--${B}${p[1]}\r\n`
      + `Content-Disposition: form-data; name="caption"\r\n\r\nhello\r\n--${B}${p[2]}\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n`
      + `Content-Type: text/plain\r\n\r\nfile text\r\n--${B}--${p[3]}\r\n`);
    const plain = parseMultipart(make(['', '', '', '']), { maxFileBytes: 1000 });
    const padded = parseMultipart(make(pads), { maxFileBytes: 1000 });
    assert.equal(plain.ok, true);
    assert.deepEqual(padded, plain);
  }), { numRuns: 200 });
});
