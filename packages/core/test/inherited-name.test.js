// A name a website, a visitor or a provider chooses is never read as a property
// of a plain object: every lookup table of the product is read through
// Object.hasOwn, a Map, or an object with no prototype, so a tag, a header or a
// host named __proto__ or constructor is an unknown name and nothing more.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { limitNesting, MAX_DEPTH } from '../../../packages/core/src/html-depth.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** Every name a plain object answers to without being given one. */
const INHERITED = ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf',
  'propertyIsEnumerable', 'toLocaleString', '__defineGetter__', '__defineSetter__', '__lookupGetter__'];
/** Those of them a page can really name a tag: a tag name starts with a letter. */
const AS_A_TAG = INHERITED.filter((n) => /^[a-z]/i.test(n));
/** A page of the bakery deep enough for the nesting bound to act. */
const deep = (tag) => `<${tag}>${'<div>'.repeat(MAX_DEPTH + 88)}Fresh bread from six.</${tag}>`;

/**
 * A table read with a bracketed key is read safely when the module asks whether
 * the key is the table's own, holds the table in a Map, or gives it no prototype.
 */
const READS_SAFELY = /Object\.hasOwn|new Map\(|Object\.create\(null\)|Object\.freeze\(|__proto__:\s*null/;
/** Tables whose key cannot come from outside, with the reason. */
const KEY_IS_THE_PRODUCT_S = {
  'packages/core/src/escape.js': "the key is one character of the module's own character class",
  'packages/core/src/answer-match.js': "the key is one Hebrew final letter from the module's own character class",
  'packages/core/src/meter.js': 'the key is the 4 or the 6 of an address the module parsed',
  'packages/core/src/address-kind.js': 'the key is the 4 or the 6 of an address the module parsed',
  'packages/core/src/crawl-spacer.js': "the key is one of the product's own lane names",
  'packages/core/src/llm.js': "the key is a provider name the product's own configuration table admits",
  'packages/core/src/llm-config.js': "the key is a provider name the product's own configuration table admits",
  'packages/core/src/provider-fetch.js': "the key is one of the product's own purposes",
  'packages/core/src/try/stats.js': "the key is one of the product's own statistic names",
  'packages/core/src/try/host-choices.js': "the key is the product's own host name, node or worker",
  'packages/server/src/sites/attention.js': "the key is one of the product's own gap names",
  'packages/server/src/sites/widget-config.js': 'the key is a glyph name the module itself chose',
  'packages/server/src/pages/preview-shell.js': "the key is one of the product's own control kinds",
  'packages/server/src/http/app.js': 'the key is a status code the server itself set',
  'packages/server/src/sso/providers.js': "the key is one of the product's own provider names",
  'packages/server/src/routes/upload.js': "the key is one of the parser's own refusal codes",
  'packages/server/src/routes/docs.js': "the key is one of the parser's own refusal codes",
  'packages/core/src/hours.js': 'the key is a weekday name the runtime itself formatted',
};

test('a page whose outermost tag is an inherited property name is read like any other page', () => {
  for (const tag of INHERITED) {
    const html = deep(tag);
    let out;
    assert.doesNotThrow(() => { out = limitNesting(html); }, `a page with a tag named ${tag} broke the read`);
    assert.ok(out.includes('Fresh bread from six.'), `the bakery's text was lost from a page with a tag named ${tag}`);
  }
});

test('a tag named after an inherited property is bounded exactly as an unknown tag is', () => {
  const plain = limitNesting(deep('bakerytag'));
  assert.ok(AS_A_TAG.length >= 6, 'a page can name a tag after an inherited property');
  for (const tag of AS_A_TAG) {
    const out = limitNesting(deep(tag));
    assert.equal(out.length - deep(tag).length, plain.length - deep('bakerytag').length,
      `a page with a tag named ${tag} was cut differently from a page with an unknown tag`);
  }
});

test('whatever name a page gives its tags, the read neither breaks nor loses the text', () => {
  fc.assert(fc.property(
    fc.array(fc.constantFrom(...AS_A_TAG, 'div', 'span', 'title', 'style', 'svg', 'bakerytag'), { minLength: 1, maxLength: 6 }),
    (tags) => {
      const html = tags.map((t) => `<${t}>`).join('') + '<div>'.repeat(MAX_DEPTH + 40) + 'Fresh bread from six.';
      let out;
      assert.doesNotThrow(() => { out = limitNesting(html); }, `a page naming ${tags.join(', ')} broke the read`);
      assert.ok(out.includes('Fresh bread from six.'), 'the text of the page was lost');
    },
  ), { numRuns: 200 });
});

test('every lookup table of the product is read so that an inherited name is an unknown name', () => {
  const bad = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) {
        const text = readFileSync(p, 'utf8');
        const path = relative(ROOT, p).split('\\').join('/');
        const tables = new Set([...text.matchAll(/^(?:export )?const ([A-Z][A-Z_0-9]{2,})\s*=\s*\{/gm)].map((m) => m[1]));
        if (tables.size === 0) continue;
        const read = [...tables].filter((name) => new RegExp(`\\b${name}\\[(?!'|"|\\d)`).test(text));
        if (read.length === 0) continue;
        if (READS_SAFELY.test(text)) continue;
        if (Object.hasOwn(KEY_IS_THE_PRODUCT_S, path)) continue;
        bad.push(`${path}: ${read.join(', ')}`);
      }
    }
  };
  for (const pkg of ['core', 'server', 'widget', 'worker', 'try']) {
    const dir = join(ROOT, 'packages', pkg, 'src');
    try { if (statSync(dir).isDirectory()) walk(dir); } catch { /* a package without a source folder */ }
  }
  assert.deepEqual(bad, [], 'a lookup table is read with a key that can come from outside and no test that the key is its own');
});

test('every table named as the product\'s own still exists where it was named', () => {
  for (const [path, reason] of Object.entries(KEY_IS_THE_PRODUCT_S)) {
    const text = readFileSync(join(ROOT, path), 'utf8');
    assert.match(text, /\b[A-Z][A-Z_0-9]{2,}\s*\[/, `${path} reads no lookup table by a bracketed key: ${reason}`);
  }
});
