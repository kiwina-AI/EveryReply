// Saving nothing to an empty settings file leaves it empty: no line is added
// that no setting asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { withValues } from '../src/config/env-file.js';

test('property: a save of no values leaves the file unchanged when it ends with a line break or is empty', () => {
  assert.equal(withValues('', {}), '');
  fc.assert(fc.property(fc.array(fc.stringMatching(/^[A-Z][A-Z0-9_]{0,8}=[a-z0-9]{0,6}$/), { maxLength: 5 }), (lines) => {
    const text = lines.length ? lines.join('\n') + '\n' : '';
    assert.equal(withValues(text, {}), text);
  }));
});
