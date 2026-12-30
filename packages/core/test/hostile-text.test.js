// one corpus of hostile text through every exported parser of core, each
// input under a time limit, every output well-formed. Subjects are found by
// reading the modules' exports, not from a hand-kept list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { readCapped, readRobotsCapped, decodeText } from '../src/read-capped.js';
import { withinTime, withinTimeAsync } from './helpers/net.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const PARSER_NAME = /^(parse|decode|normalise|clean|chunk|slug|prose|flatten|finish|collapse|pageModel|pageWords|sitemapHints|canonical|isExcluded|isTooBroad|splitLines|cutToLast|languageOf|documentLabel|stripCredentials|baseHost|homeUrl|rewriteAppScheme|isActionLabel|isProseAttribute|limitNesting|globMatch)/;
const LIMIT_MS = 5000;
const BASE = 'https://www.example.com/a/b';

const big = (s, n) => s.repeat(n);
export const CORPUS = [
  ['nested brackets depth 50', big('[', 50) + 'x' + big('](https://www.example.com/y)', 50)],
  ['image brackets depth 50', big('![', 50) + 'x' + big('](y)', 50)],
  ['many open brackets', big('[', 200000)],
  ['bracket paren soup', big('](', 100000) + big('[x', 100000)],
  ['entities', big('&amp;&lt;&#x110000;&#xD800;&#99999999999;&bogus;&', 20000)],
  ['lone ampersands', big('&', 300000)],
  ['Turkish dotted I', big('İıIi İSTANBUL <İMG SRC=x> ', 20000)],
  ['German sharp s', big('Straße STRASSE ẞ ß ', 20000)],
  ['UTF-8 BOM', '﻿<html><title>t</title>User-agent: *\nDisallow: /\n'],
  ['lone surrogates', big('a\ud800b\udfffc', 10000)],
  ['CRLF and lone CR', big('line one\r\nline two\rline three\n', 30000)],
  ['very long line', big('a', 2000000)],
  ['long href', '<a href="' + big('x', 1000000)],
  ['many unclosed tags', big('<div ', 200000)],
  ['many unclosed attributes', big('<a href="', 200000)],
  ['script href soup', '<script>' + big("href='", 200000) + '</script>'],
  ['stars', 'User-agent: *\nDisallow: ' + big('*a', 100000) + '\n'],
  ['hashes', big('#', 300000)],
  ['loc soup', big('<loc>', 100000) + big('</loc', 100000)],
  ['cdata soup', big('<![CDATA[', 100000)],
  ['custom element prose', '<x-a text="' + big('word ', 50000) + '"></x-a>'],
  ['deep nesting', big('<li><ul>', 50000)],
  ['open elements then unmatched end tags', '<urlset>' + big('<a>', 100000) + big('</b>', 100000)],
  ['a full depth then unmatched end tags', big('<a>', 512) + big('</b>', 500000)],
  ['percent soup', big('%', 100000) + big('%e2%82', 50000)],
  ['urls', big('https://www.example.com/a ', 50000)],
  ['nul and controls', big('\u0000\u0001\u001b[31m', 50000)],
];

async function parserSubjects() {
  const out = [];
  for (const f of readdirSync(SRC).filter((n) => n.endsWith('.js'))) {
    const mod = await import(new URL(f, new URL('../src/', import.meta.url)).href);
    for (const [name, fn] of Object.entries(mod)) {
      if (typeof fn === 'function' && PARSER_NAME.test(name) && !/^[A-Z]/.test(name)) out.push({ name: `${f}:${name}`, fn });
    }
  }
  return out;
}

/** Well-formed output: a string, a boolean, null, or a plain structure of those. */
function wellFormed(v, depth = 0) {
  if (depth > 8 || v === null || v === undefined) return true;
  if (['string', 'boolean', 'number'].includes(typeof v)) return typeof v !== 'number' || Number.isFinite(v);
  if (v instanceof Map) return [...v.entries()].every(([k, x]) => wellFormed(k, depth + 1) && wellFormed(x, depth + 1));
  if (Array.isArray(v)) return v.slice(0, 1000).every((x) => wellFormed(x, depth + 1));
  if (typeof v === 'object') return Object.values(v).every((x) => wellFormed(x, depth + 1));
  return false;
}

test('every exported text parser handles the hostile corpus in time with well-formed output', async () => {
  const subjects = await parserSubjects();
  assert.ok(subjects.length >= 25, `found ${subjects.length} parsers`);
  for (const { name, fn } of subjects) {
    for (const [label, input] of CORPUS) {
      let out;
      try {
        out = withinTime(() => fn(input, BASE), LIMIT_MS, `${name} on ${label}`);
      } catch (err) {
        assert.ok(!(err instanceof RangeError), `${name} on ${label}: ${err.message}`);
        assert.ok(!String(err.message).includes(' took '), err.message);
        continue;
      }
      if (out && typeof out.then === 'function') out = await withinTimeAsync(out.catch(() => null), LIMIT_MS, `${name} on ${label}`);
      assert.ok(wellFormed(out), `${name} on ${label}: output is well-formed`);
    }
  }
});

test('byte readers handle BOMs, UTF-16, truncated and corrupt gzip in time and fail closed', async () => {
  const html = '<html><body><p>Straße İstanbul</p></body></html>';
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(html, 'utf16le')]);
  assert.equal(decodeText(utf16), html);
  const gz = gzipSync(big('User-agent: *\r\nDisallow: /x\r', 5000));
  const corrupt = Buffer.from(gz);
  corrupt.fill(0x55, 30, 80);
  const inputs = [['utf16', utf16], ['truncated gzip', gz.subarray(0, gz.length >> 1)], ['corrupt gzip', corrupt],
    ['gzip header only', gz.subarray(0, 10)], ['magic only', Buffer.from([0x1f, 0x8b])], ['empty', Buffer.alloc(0)]];
  for (const [label, bytes] of inputs) {
    const page = await withinTimeAsync(readCapped(bytes).then((r) => r, (e) => e), LIMIT_MS, label);
    if (label.includes('gzip') || label.includes('magic')) assert.equal(page.code, 'CORRUPT_BODY', label);
    const robots = await withinTimeAsync(readRobotsCapped(bytes).then((r) => r, (e) => e), LIMIT_MS, label);
    if (robots instanceof Error) assert.equal(robots.code, 'CORRUPT_BODY', label);
    else assert.equal(typeof robots.text, 'string');
  }
});
