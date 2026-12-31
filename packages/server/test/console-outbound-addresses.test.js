// Every address the console sends an operator to is on a published site: the product's own
// repository wiki on GitHub, or Cloudflare's dashboard. A documentation site that was never
// published cannot be linked again. Addresses are found by searching the console's source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const UI = new URL('../ui/', import.meta.url);
const PUBLISHED = new Set(['github.com', 'dash.cloudflare.com', 'challenges.cloudflare.com']);
// Reserved example names and the local machine are shown as samples, never linked.
const SAMPLE = /(^|\.)example\.(com|org|net)$|^localhost$|^www\.w3\.org$/;

function addresses() {
  const out = [];
  for (const n of readdirSync(UI, { recursive: true }).map(String)) {
    if (!/\.(js|html)$/.test(n)) continue;
    for (const m of readFileSync(new URL(n, UI), 'utf8').matchAll(/https?:\/\/[A-Za-z0-9.-]+[^\s'"`;)]*/g)) out.push({ file: n, url: m[0] });
  }
  return out;
}

test('every outbound address of the console is on a published site', () => {
  const found = addresses().filter((a) => !SAMPLE.test(new URL(a.url).hostname));
  assert.ok(found.length >= 3, 'no outbound address found');
  assert.deepEqual(found.filter((a) => !PUBLISHED.has(new URL(a.url).hostname)), []);
});

test('every GitHub address of the console is a page of one repository wiki', () => {
  const gh = addresses().filter((a) => new URL(a.url).hostname === 'github.com').map((a) => new URL(a.url).pathname.split('/'));
  assert.ok(gh.length >= 1, 'no GitHub address found');
  for (const p of gh) {
    assert.equal(p[3], 'wiki', p.join('/'));
    assert.ok(p[4], p.join('/'));
    assert.equal(`${p[1]}/${p[2]}`, `${gh[0][1]}/${gh[0][2]}`);
  }
});
