// Every reading of a stored opening-hours time reads the time, not its text.
// Subjects are found by search: a module holding opening hours that compares two
// times brings both to one form first, through parseTime or padTime. The property
// holds the console's judgement of a stored window against the core's arithmetic,
// over every form the store accepts ("9:00" and "09:00" alike).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { sourceFiles, hits } from './helpers/source.js';
import { parseTime } from '../../core/src/hours.js';
import { t } from '../../core/src/strings.js';
import './helpers/browser-modules.js';

const { draftFrom, invalid, keptOvernight, padTime, withTime } = await import('../ui/console/screens/hours-rules.js');
import { TIMES } from '../ui/console/screens/hours-time.js';

const SITE = 'https://www.bakery.example/';
const text = (m, pad) => `${pad ? String(Math.floor(m / 60)).padStart(2, '0') : String(Math.floor(m / 60))}:${String(m % 60).padStart(2, '0')}`;
const stored = (start, end) => ({ site_url: SITE, hours: { mode: 'schedule', tz: 'UTC', capture: false, message: '', windows: [{ day: 1, start, end }] } });

// Which module normalised a time the comparison reads, where the comparison
// itself is not in the module that normalised it.
const READS_A_NORMALISED_TIME = Object.freeze({
  'packages/server/ui/console/screens/hours.js': 'compares the draft `draftFrom` built, whose times padTime has brought to one form',
});

test('every comparison of two opening-hours times is made on times brought to one form', () => {
  const files = [
    ...sourceFiles({ sub: 'src' }),
    ...sourceFiles({ sub: 'ui' }),
  ].filter((f) => /\bhours\b/i.test(f.text));
  assert.ok(files.length >= 3, `${files.length} modules hold opening hours`);
  const COMPARE = /([A-Za-z_$][\w$.?]*(?:start|end|Start|End))\s*(?:<=|>=|<|>)\s*([A-Za-z_$][\w$.?]*(?:start|end|Start|End)|'[\d:]+')/;
  const compares = files.filter((f) => COMPARE.test(f.text));
  assert.ok(compares.length >= 3, `${compares.length} modules compare two times`);
  const loose = compares.filter((f) => !/\b(parseTime|padTime)\b/.test(f.text) && !READS_A_NORMALISED_TIME[f.path]);
  assert.deepEqual(loose.map((f) => f.path), [], `${hits(compares, COMPARE).join('\n')}`);
});

test('the console reads a stored window as the core reads it, in every form the store accepts', () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 1439 }), fc.integer({ min: 0, max: 1439 }), fc.boolean(), fc.boolean(), (a, b, pa, pb) => {
    fc.pre(a !== b);
    const s = text(a, pa), e = text(b, pb);
    const h = draftFrom(stored(s, e));
    const day = h.days[1];
    assert.equal(parseTime(day.start), a, `${s} read as ${day.start}`);
    assert.equal(parseTime(day.end), b, `${e} read as ${day.end}`);
    assert.equal(keptOvernight(day), b < a, `${s}-${e}: past midnight for the core is ${b < a}`);
    assert.equal(invalid(h, t), '', `${s}-${e} is a stored window and is never refused`);
    assert.ok(withTime(TIMES, day.start).includes(day.start), `${day.start} is not offered`);
    assert.ok(withTime([...(keptOvernight(day) ? [day.end] : []), ...TIMES.filter((x) => x > day.start)], day.end).includes(day.end), `${day.end} is not offered`);
    // Another day turned on leaves the stored window saveable.
    const other = draftFrom(stored(s, e));
    other.days[3].on = true;
    assert.equal(invalid(other, t), '', `${s}-${e}: a change elsewhere blocks the save`);
  }), { numRuns: 2000 });
});

test('padTime brings every form the core accepts to the one form the screen compares', () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 1440 }), fc.boolean(), (m, pad) => {
    const written = text(Math.min(m, 1440), pad);
    if (parseTime(written) === null) return;
    const padded = padTime(written);
    assert.equal(parseTime(padded), parseTime(written), written);
    assert.match(padded, /^\d{2}:\d{2}$/, written);
  }), { numRuns: 1500 });
});

test('the bakery whose Monday is stored 9:00 to 17:00 is not read as open past midnight', () => {
  const h = draftFrom(stored('9:00', '17:00'));
  assert.equal(keptOvernight(h.days[1]), false);
  assert.equal(invalid(h, t), '');
  h.days[1].end = '18:00';
  assert.equal(invalid(h, t), '', 'a change to the stored window is refused');
});
