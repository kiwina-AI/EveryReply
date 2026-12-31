// Stopping a background job hands back the pass still running, and every job
// the server schedules is stopped that way: a shutdown never closes the store
// under a sweep.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { scheduleJob } from '../src/jobs/schedule.js';

test('a stop during a pass resolves only when the pass ends, and no pass overlaps another', async () => {
  let release;
  let passes = 0;
  let active = 0;
  let overlap = false;
  const stop = scheduleJob(async () => {
    passes += 1; active += 1; if (active > 1) overlap = true;
    await new Promise((r) => { release = r; });
    active -= 1;
  }, 5, { repeat: true });
  while (!release) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 30));
  let stopped = false;
  const done = stop().then(() => { stopped = true; });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(stopped, false, 'the stop did not wait for the pass');
  release();
  await done;
  assert.equal(stopped, true);
  assert.equal(passes, 1);
  assert.equal(overlap, false);
  await scheduleJob(async () => { throw new Error('x'); }, 100000, { repeat: false })();
});

test('every scheduled job goes through the one scheduler, and the server waits for each stop', () => {
  const dir = new URL('../src/jobs/', import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.js') && n !== 'schedule.js')) {
    const text = readFileSync(new URL(f, dir), 'utf8');
    assert.doesNotMatch(text, /\bset(Interval|Timeout)\(/, `${f} keeps its own timer`);
  }
  const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(server, /const jobs = stops\.map\(\(stop\) => stop\(\)\);[\s\S]*await Promise\.all\(jobs\);/);
  assert.match(server, /await ctx\.preview\.renders\.settled\(\);/);
});
