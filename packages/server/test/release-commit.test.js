// The commit /api/version reports: the stamp file first, then GIT_SHA, with
// "unknown" or empty in either counting as absent, and never guessed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCommit } from '../src/release.js';

const absentValues = ['', 'unknown', ' unknown\n', '\n', '   '];

test('property: an absent stamp, in any of its forms, falls back to GIT_SHA, and a known stamp wins', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'er-commit-'));
  try {
    const stamp = join(dir, 'COMMIT');
    const sha = fc.stringMatching(/^[0-9a-f]{7,40}$/);
    await fc.assert(fc.asyncProperty(fc.option(fc.constantFrom(...absentValues)), fc.option(fc.oneof(sha, fc.constantFrom(...absentValues))), sha, async (stamped, env, known) => {
      await rm(stamp, { force: true });
      if (stamped !== null) await writeFile(stamp, stamped);
      const fromEnv = env && env.trim() && env.trim() !== 'unknown' ? env.trim() : null;
      assert.equal(readCommit({ GIT_SHA: env ?? undefined }, stamp), fromEnv);
      await writeFile(stamp, known + '\n');
      assert.equal(readCommit({ GIT_SHA: env ?? undefined }, stamp), known);
    }), { numRuns: 200 });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
