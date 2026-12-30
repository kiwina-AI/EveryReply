// The administrator socket's address always fits the kernel's bound, wherever the data and the temporary folder are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { adminSocketPath } from '../src/admin-socket.js';

test('every socket address fits in 100 bytes', () => {
  const saved = process.env.TMPDIR;
  try {
    fc.assert(fc.property(fc.integer({ min: 1, max: 200 }), fc.integer({ min: 1, max: 200 }), (store, tmp) => {
      process.env.TMPDIR = '/' + 'T'.repeat(tmp);
      const p = adminSocketPath('/' + 's'.repeat(store) + '/everyreply.json');
      assert.ok(Buffer.byteLength(p) <= 100, p);
    }));
  } finally { if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved; }
});
