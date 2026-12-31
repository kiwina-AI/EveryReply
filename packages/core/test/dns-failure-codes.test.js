// A name that does not resolve is reported as not found whichever code the
// resolver used, and every check of such a code reads the one shared set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DNS_FAILURE_CODES, READ_CODES } from '../src/read-error.js';
import { buildFailure } from '../src/try/build.js';
import { failureSentence } from '../src/read-failure.js';
import { PASS_THROUGH_CODES } from '../src/robots-cache.js';
import { t } from '../src/strings.js';

test('every failed-lookup code is a not-found website in a build, the lookup sentence in a read, and passes through robots.txt', () => {
  const notFound = buildFailure(Object.assign(new Error('x'), { code: READ_CODES.DNS }), 'www.bakery.example').error;
  const dns = t('api.fetch-failure.dns', { host: 'www.bakery.example' });
  for (const code of ['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME', 'EAI_NODATA']) {
    assert.ok(DNS_FAILURE_CODES.has(code), code);
    const err = Object.assign(new Error('x'), { code });
    assert.equal(buildFailure(err, 'www.bakery.example').error, notFound, code);
    assert.equal(failureSentence(err, 'https://www.bakery.example/'), dns, code);
    assert.ok(PASS_THROUGH_CODES.has(code), code);
  }
});

test('no source names a failed-lookup code outside the shared set', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (name === 'node_modules' || name === 'test') continue;
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.js') && !p.endsWith(join('core', 'src', 'read-error.js'))) {
        const text = readFileSync(p, 'utf8');
        for (const code of DNS_FAILURE_CODES) if (text.includes(`'${code}'`) || text.includes(`"${code}"`)) found.push(`${p}: ${code}`);
      }
    }
  };
  for (const pkg of readdirSync(root)) if (statSync(join(root, pkg)).isDirectory()) walk(join(root, pkg, 'src'));
  assert.deepEqual(found, []);
});
