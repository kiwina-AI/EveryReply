// A probe for the absence of an optional part answers absence only for that
// part: a fault inside it, a dependency of its own missing included, stops the
// start instead of passing as "not installed".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { importOptional } from '../../../packages/server/src/server.js';

/** The failure Node reports for a package that is not installed. */
function notFound(message) {
  return Object.assign(new Error(message), { code: 'ERR_MODULE_NOT_FOUND' });
}

const PART = '@everyreply/try';

test('the part itself missing is absence', async () => {
  const err = notFound(`Cannot find package '${PART}' imported from /app/packages/server/src/server.js`);
  assert.equal(await importOptional(async () => { throw err; }, PART), null);
});

test('property: a package missing inside the part stops the start', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('pg', 'sharp', '@aws-sdk/client-s3', 'undici', `${PART}-helper`, `x-${PART}`),
    fc.constantFrom(
      '/app/packages/try/src/index.js', '/app/packages/try/src/routes.js',
      `/app/node_modules/${PART}/src/index.js`,
    ),
    async (inner, from) => {
      const err = notFound(`Cannot find package '${inner}' imported from ${from}`);
      await assert.rejects(() => importOptional(async () => { throw err; }, PART), (e) => e === err,
        `a package missing inside the part passed as absence: ${inner}`);
    },
  ), { numRuns: 100 });
});

test('property: no other failure of the part passes as absence', async () => {
  await fc.assert(fc.asyncProperty(
    fc.oneof(
      fc.constant(Object.assign(new SyntaxError('Unexpected token'), { code: undefined })),
      fc.constant(Object.assign(new Error('boom'), { code: 'ERR_REQUIRE_ESM' })),
      fc.constant(Object.assign(new Error(`Cannot find module '/app/packages/try/src/missing.js' imported from /app/packages/try/src/index.js`), { code: 'ERR_MODULE_NOT_FOUND' })),
      fc.constant(notFound(`Cannot find package '${PART}'`)),
    ),
    async (err) => {
      await assert.rejects(() => importOptional(async () => { throw err; }, PART), (e) => e === err,
        `a failure of the part passed as absence: ${err.message}`);
    },
  ), { numRuns: 60 });
});

test("the bakery's installation stops when the Try part's own database driver is missing", async () => {
  const err = notFound("Cannot find package 'pg' imported from /app/packages/try/src/store.js");
  await assert.rejects(() => importOptional(async () => { throw err; }, PART), (e) => e === err);
});
