// The PDF reader sends the server no more text than a document may keep, however
// much text one page holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { makePdf } from './helpers/sites-app.js';

function read(bytes, maxChars) {
  return new Promise((resolve, reject) => {
    const posted = [];
    const w = new Worker(new URL('../src/sites/pdf-worker.js', import.meta.url), { workerData: { data: bytes, maxChars, maxPages: 10 } });
    w.on('message', (m) => { if (typeof m.page === 'string') posted.push(m.page); if (m.done || m.error || m.failed) { w.terminate(); resolve({ posted, m }); } });
    w.on('error', reject);
  });
}

test('one page with more text than the cap crosses to the server cut to the cap', async () => {
  const pdf = makePdf(Array.from({ length: 40 }, (_, i) => `Line ${i} of the menu with fresh bread and pastries every morning`));
  for (const cap of [10, 100, 1000]) {
    const { posted, m } = await read(pdf, cap);
    assert.equal(m.done, true);
    assert.ok(posted.join('').length <= cap, `${cap}: ${posted.join('').length}`);
    assert.ok(posted.join('').length > 0);
  }
});
