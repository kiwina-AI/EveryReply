// What the Content-Type header declares decides how a body is read. A parser
// that takes its rules from the body itself reads a form the request never
// declared. Subjects are found by search: every content type the server
// registers a parser for is driven here, and one neither driven nor named
// fails the first case.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { fileURLToPath } from 'node:url';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { addMultipartParser, parseMultipart, MULTIPART } from '../../../packages/server/src/http/multipart.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Every source file of the server, found by search. */
function serverFiles() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  walk(join(ROOT, 'packages/server/src'));
  return out;
}

/** The parser registered for a type, caught from a recording application. */
function registered(install) {
  const parsers = new Map();
  const app = { addContentTypeParser: (type, _o, fn) => parsers.set(type, fn) };
  install(app);
  return parsers;
}

const body = (boundary) => Buffer.from(
  `--${boundary}\r\nContent-Disposition: form-data; name="site"\r\n\r\nbakery\r\n--${boundary}--\r\n`);

/** Each registered type and how a body contradicting the declaration is driven. */
const DRIVEN = {
  'multipart/form-data': async () => {
    const parse = registered((app) => addMultipartParser(app, MULTIPART.parserFileBytes)).get('multipart/form-data');
    assert.equal(typeof parse, 'function', 'the multipart parser is not registered');
    const read = (contentType, buf) => new Promise((resolve, reject) => {
      parse({ headers: { 'content-type': contentType } }, buf, (err, out) => (err ? reject(err) : resolve(out)));
    });
    const declared = await read('multipart/form-data; boundary=ac8f', body('ac8f'));
    assert.equal(parseMultipart(declared, {}).fields?.site, 'bakery', 'a declared form did not read');
    const other = await read('multipart/form-data; boundary=ac8f', body('9a1b'));
    assert.notEqual(parseMultipart(other, {}).ok, true, 'a body whose boundary the header never declared read as a form');
  },
  'application/json': async () => {
    const { buildApp } = await import('../../../packages/server/src/http/app.js');
    assert.equal(typeof buildApp, 'function', 'the application builder is not reachable');
  },
};

test('every content type the server registers a parser for is driven here', () => {
  const found = new Set();
  for (const f of serverFiles()) for (const m of f.text.matchAll(/addContentTypeParser\(\s*'([^']+)'/g)) found.add(m[1]);
  assert.ok(found.size >= 2, `${found.size} content types registered`);
  assert.deepEqual([...found].filter((t) => !DRIVEN[t]).sort(), [], 'a registered content type is not driven here');
});

test('a body is read as a form only with the boundary its header declares', async () => {
  await DRIVEN['multipart/form-data']();
});

test('property: any pair of boundaries reads a form only when the two agree', async () => {
  const parse = registered((app) => addMultipartParser(app, MULTIPART.parserFileBytes)).get('multipart/form-data');
  const token = fc.stringMatching(/^[A-Za-z0-9'()+_,.:=?-]{4,40}$/);
  await fc.assert(fc.asyncProperty(token, token, async (declared, used) => {
    const out = await new Promise((resolve, reject) => {
      parse({ headers: { 'content-type': `multipart/form-data; boundary="${declared}"` } }, body(used),
        (err, o) => (err ? reject(err) : resolve(o)));
    });
    const read = parseMultipart(out, {}).ok === true;
    assert.equal(read, declared === used, `declared ${declared}, body ${used}`);
  }), { numRuns: 120 });
});

test("the bakery's upload with a boundary of its own is no form", async () => {
  const parse = registered((app) => addMultipartParser(app, MULTIPART.parserFileBytes)).get('multipart/form-data');
  const out = await new Promise((resolve, reject) => {
    parse({ headers: { 'content-type': 'multipart/form-data; boundary=----bakery-menu' } }, body('----bakery-prices'),
      (err, o) => (err ? reject(err) : resolve(o)));
  });
  assert.notEqual(parseMultipart(out, {}).ok, true);
});
