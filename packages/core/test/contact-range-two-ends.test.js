// A number a model writes is grounded or it is reported: the one allowance is a
// range, two ends joined by one dash, and nothing else. The runs are stated as a
// property over numbers the case makes itself, and the checker that decides is
// found by search, so a second checker added later fails the scan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { groundsIndex, checkContacts, phoneRuns } from '../src/answer-contacts.js';

const DIGIT = fc.constantFrom(...'0123456789');
const GROUP = fc.array(DIGIT, { minLength: 1, maxLength: 4 }).map((d) => d.join(''));
const JOINT = fc.constantFrom('-', ' - ', '.', String.fromCharCode(0x2010), String.fromCharCode(0x2013));

/** The grounds: every group of the run as a number of its own, never as one run. */
const grounds = (groups) => groundsIndex(`Prices: ${groups.map((g) => `${g} shekels`).join(', ')}.`);

/**
 * Whether a run of groups reads as a range: exactly one dash joint, each side of
 * it one group or two groups joined by a point.
 * @param {string[]} joints
 */
function readsAsRange(joints, groups) {
  const dash = joints.map((j, i) => (j.trim() !== '.' ? i : -1)).filter((i) => i >= 0);
  if (dash.length !== 1) return false;
  const left = joints.slice(0, dash[0]);
  const right = joints.slice(dash[0] + 1);
  if (left.length > 1 || right.length > 1) return false;
  // Two whole numbers are a range only of one length and rising ("2019-2023", never "555-1234").
  if (left.length === 0 && right.length === 0) return groups[0].length === groups[1].length && Number(groups[0]) < Number(groups[1]);
  return true;
}

test('property: a run of numbers is grounded only as a range of two ends, whatever its groups and their joints', () => {
  let ranges = 0, reported = 0, manyGroups = 0;
  fc.assert(fc.property(fc.array(GROUP, { minLength: 2, maxLength: 4 }), fc.array(JOINT, { minLength: 1, maxLength: 3 }), (groups, joints) => {
    fc.pre(joints.length === groups.length - 1);
    const run = groups.map((g, i) => (i === 0 ? g : joints[i - 1] + g)).join('');
    const answer = `Call ${run} today.`
    const seen = phoneRuns(answer);
    fc.pre(seen.length === 1 && seen[0].run === run);
    const index = grounds(groups);
    const out = checkContacts(answer, index);
    if (readsAsRange(joints, groups)) {
      ranges += 1;
      assert.deepEqual(out.unverifiedNumbers, [], `read as a range: ${run}`);
    } else {
      reported += 1;
      if (groups.length > 2) manyGroups += 1;
      assert.deepEqual(out.unverifiedNumbers, [run], `not a range: ${run}`);
    }
  }), { numRuns: 1500 });
  assert.ok(ranges > 20, `no range was read as one (${ranges})`);
  assert.ok(reported > 20, `nothing was reported (${reported})`);
  assert.ok(manyGroups > 20, `no run of three groups or more was reported (${manyGroups})`);
});

test('a range of grounded ends stands, and the ends may be written with a point or a colon', () => {
  const index = groundsIndex('Open 9.00 to 17.30; renovated 2019 and 2023.');
  for (const run of ['2019-2023', '2019 - 2023', `2019${String.fromCharCode(0x2013)}2023`, '9.00-17.30']) {
    assert.deepEqual(checkContacts(`We were ${run}.`, index).unverifiedNumbers, [], run);
  }
});

test('one checker decides that a number is not grounded', () => {
  const root = new URL('../../', import.meta.url).pathname;
  const files = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) { if (!['node_modules', 'test', 'build'].includes(e.name)) walk(p); } else if (p.endsWith('.js')) files.push(p); } };
  walk(root);
  assert.ok(files.length > 50, 'the source files were not found');
  const deciders = files.filter((f) => /unverifiedNumbers\.push\(/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length));
  assert.deepEqual(deciders, ['core/src/answer-contacts.js']);
});
