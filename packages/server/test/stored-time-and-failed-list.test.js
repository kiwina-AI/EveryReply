// A stored time the server refuses is no time on the Hours screen; a delivery whose failed list is not a list delivers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import './helpers/browser-modules.js';
import { parseTime } from '../../core/src/hours.js';
import { deliverAnswer } from '../../core/src/answer.js';

const { padTime } = await import('../ui/console/screens/hours-rules.js');

test('the Hours screen keeps a stored time exactly when the server would accept it', () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 99 }), fc.integer({ min: 0, max: 99 }), (h, m) => {
    const v = `${h}:${String(m).padStart(2, '0')}`;
    const shown = padTime(v);
    return parseTime(v) === null ? shown === '' : parseTime(shown) === parseTime(v) && /^\d{2}:\d{2}$/.test(shown);
  }), { numRuns: 400 });
});

test('a failed list of any shape never stops an answer being delivered', () => {
  for (const failed of [42, 'ab', {}, null, undefined, true]) {
    const d = deliverAnswer('Open at nine.', /** @type {any} */ ({ allowed: [], failed, grounds: '', citable: [], source: null, found: true, notFound: null, cutOff: null }));
    assert.equal(d.answer, 'Open at nine.');
  }
});
