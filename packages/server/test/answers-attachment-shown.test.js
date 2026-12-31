// The attachment area and the live preview of the curated-answer editor show one attachment:
// a file chosen and not yet saved before the stored one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { shownAttachment } = await import('../ui/console/screens/answers-attachment.js');

const stored = { id: 'a1', name: 'menu.pdf', mime: 'application/pdf', inline: false, size: 2048 };
const staged = { name: 'prices.pdf', type: 'application/pdf', size: 4096 };

test('a chosen file is shown before the stored one, and a removed stored one is not shown', () => {
  assert.deepEqual(shownAttachment({ staged }, { attachment: stored }), { staged: true, file: { name: 'prices.pdf', mime: 'application/pdf', size: 4096 } });
  assert.deepEqual(shownAttachment({}, { attachment: stored }), { staged: false, file: stored });
  assert.equal(shownAttachment({ remove: true }, { attachment: stored }), null);
  assert.equal(shownAttachment({}, null), null);
});

test('the attachment area and the preview read the attachment from the one rule', () => {
  const src = readFileSync(new URL('../ui/console/screens/answers-editor.js', import.meta.url), 'utf8');
  for (const fn of ['function attachment(', 'function preview(']) {
    const body = src.slice(src.indexOf(fn), src.indexOf('\n}\n', src.indexOf(fn)));
    assert.match(body, /shownAttachment\(ed, row\)/, fn);
    assert.doesNotMatch(body, /row\?\.attachment && !ed\.remove/, fn);
  }
});
