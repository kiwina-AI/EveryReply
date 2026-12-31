// Text holding U+0000, from any source, is stored by Postgres as the file store
// keeps it less that one character, in plain columns and inside JSON alike.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fc from 'fast-check';
import pg from 'pg';
import { ensurePgcrypto } from './helpers/pg-extension.js';
import { pgParams, jsonParam } from '../src/store/pg-text.js';
import { PgStore } from '../src/store/pg-store.js';
import { timed, meetsBound } from '../../core/test/helpers/timing.js';

const DB = process.env.TEST_DATABASE_URL || '';

test('property: a value sent to Postgres never holds U+0000, raw or escaped in JSON, and JSON stays the same JSON less that character', () => {
  fc.assert(fc.property(fc.jsonValue(), fc.string(), (value, raw) => {
    const withNul = JSON.parse(JSON.stringify(value), (_k, v) => (typeof v === 'string' ? `${v}\u0000${v}` : v));
    const [json, text] = pgParams([jsonParam(withNul), `${raw}\u0000`]);
    assert.ok(!String(text).includes('\u0000'));
    assert.ok(!String(json).includes('\\u0000') && !String(json).includes('\u0000'), String(json));
    const back = JSON.parse(String(json));
    const expect = JSON.parse(JSON.stringify(withNul), (_k, v) => (typeof v === 'string' ? v.replace(/\u0000/g, '') : v));
    assert.deepEqual(back, expect);
  }), { numRuns: 300 });
  assert.equal(pgParams(['a\\\\u0000b'])[0], 'a\\\\u0000b', 'an escaped backslash followed by u0000 is text, not the character');
  assert.equal(pgParams(['type \\u0000 to end'])[0], 'type \\u0000 to end', 'six characters of plain text are kept');
});

test('Postgres stores a site, a curated answer and a conversation whose text holds U+0000', { skip: DB ? false : 'TEST_DATABASE_URL is unset' }, async () => {
  const schema = 'nul_' + randomBytes(6).toString('hex');
  const admin = new pg.Client({ connectionString: DB });
  await admin.connect();
  await ensurePgcrypto(admin);
  await admin.query(`CREATE SCHEMA ${schema}`);
  const s = new PgStore({ pool: { connectionString: DB, options: `-c search_path=${schema}`, max: 2 } });
  try {
    await s.init();
    const t = (await s.createTenant({ name: 'bake\u0000ry', site_url: 'https://www.bakery.example/' })).row;
    assert.equal(t.name, 'bakery');
    const o = await s.addOverride(t.id, { question: 'Hours\u0000?', answer: 'Eight\u0000.' });
    assert.ok(o);
    const c = await s.addConversation(t.id, { channel: 'widget', question: 'q\u0000', answer: 'a\u0000', sources: [], trace: { note: 'x\u0000y' }, session_id: 's1', closed: false });
    assert.ok(c);
  } finally {
    await s.close();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});

test('JSON text with a long run of escaped U+0000 is cleaned in one pass, and its value is the value less that character', () => {
  const run = '\\u0000'.repeat(60000);
  const text = jsonParam({ a: `x${'\u0000'.repeat(60000)}y`, b: ['\\', '\u0000\\u0000'] });
  const [out] = pgParams([text]);
  assert.equal(meetsBound(() => { const ms = timed(() => pgParams([text])); return ms < 500 ? '' : `linear: ${Math.round(ms)} ms`; }), '');
  assert.deepEqual(JSON.parse(out), { a: 'xy', b: ['\\', '\\u0000'] });
  fc.assert(fc.property(fc.jsonValue(), (v) => {
    const s = JSON.stringify(v);
    const strip = (x) => (typeof x === 'string' ? x.replace(/\u0000/g, '') : Array.isArray(x) ? x.map(strip) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k.replace(/\u0000/g, ''), strip(y)])) : x);
    const [o] = pgParams([jsonParam(v)]);
    assert.deepEqual(JSON.parse(o), strip(JSON.parse(s)));
  }), { numRuns: 500 });
  assert.ok(run.length > 0);
});

test('text a visitor writes that only looks like JSON keeps every character but U+0000, as the file store keeps it', () => {
  fc.assert(fc.property(fc.jsonValue(), (v) => {
    const typed = JSON.stringify(v) + '';
    const withEscape = typed.replace(/^([[{"])/, '$1') + ' {"x":"\\u0000"}';
    const [out] = pgParams([withEscape]);
    assert.equal(out, withEscape.replace(/\u0000/g, ''));
  }), { numRuns: 300 });
  assert.equal(pgParams(['{"x":"\\u0000"}'])[0], '{"x":"\\u0000"}');
});

test('every value the Postgres store writes into a jsonb column goes through the one JSON parameter', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('../src/store/', import.meta.url);
  const files = readdirSync(dir).filter((f) => /^pg-store.*\.js$/.test(f));
  assert.ok(files.length >= 2, 'no subjects found');
  for (const f of files) assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8'), /JSON\.stringify\(/, f);
});
