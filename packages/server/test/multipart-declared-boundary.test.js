// A multipart body is read with the boundary its Content-Type declares, and no other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { declaredBoundaryOpens } from '../src/http/multipart.js';

const token = fc.stringMatching(/^[A-Za-z0-9'()+_,./:=?-]{1,70}$/);

test('a body opens a form only with the delimiter its header declares', () => {
  fc.assert(fc.property(token, token, (declared, used) => {
    const body = Buffer.from(`--${used}\r\nContent-Disposition: form-data; name="a"\r\n\r\nx\r\n--${used}--\r\n`);
    const ct = `multipart/form-data; boundary="${declared}"`;
    assert.equal(declaredBoundaryOpens(ct, body), declared === used);
  }));
  const body = Buffer.from('--abc \t\r\nrest');
  assert.equal(declaredBoundaryOpens('multipart/form-data; boundary=abc', body), true);
  assert.equal(declaredBoundaryOpens('multipart/form-data', body), false);
  assert.equal(declaredBoundaryOpens('multipart/form-data; boundary=ab', body), false);
});
