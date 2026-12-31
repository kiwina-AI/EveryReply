import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readModelJson, stripFences } from '../src/llm-json.js';
import { LlmError } from '../src/llm-error.js';
import { t } from '../src/strings.js';
import { timed, meetsBound } from './helpers/timing.js';

test('plain, fenced and prefixed JSON is read untouched', () => {
  assert.deepEqual(readModelJson('{"found":true}').value, { found: true });
  assert.deepEqual(readModelJson('```json\n{"found":false}\n```').value, { found: false });
  const r = readModelJson('Here you go: {"a":[1,2]} thanks');
  assert.deepEqual(r.value, { a: [1, 2] });
});

test('a cut-off reply is closed and marked truncated', () => {
  const r = readModelJson('{"found":true,"answer":"We open at 9","sources":["https://www.example.com/a","https://www.ex');
  assert.equal(r.truncated, true);
  assert.equal(r.value.found, true);
  assert.equal(r.value.answer, 'We open at 9');
  const r2 = readModelJson('{"a":{"b":1},"c":2');
  assert.deepEqual(r2.value, { a: { b: 1 } }); // the walk back through } positions comes first
  assert.equal(r2.truncated, true);
});

test('salvage: prose becomes the answer, SOURCE line becomes the source', () => {
  const r = readModelJson('answer: "We bake daily."\nSOURCE: https://www.example.com/bakery', 'answer');
  assert.equal(r.salvaged, true);
  assert.equal(r.value.answer, 'We bake daily.');
  assert.equal(r.value.source, 'https://www.example.com/bakery');
  assert.equal(r.value.found, null);
});

test('salvage: the pick schema keeps up to 5 addresses from prose', () => {
  const urls = Array.from({ length: 7 }, (_, i) => `https://www.example.com/p${i}`);
  const r = readModelJson(`Pages: ${urls.join(' ')}`, 'pick');
  assert.deepEqual(r.value.urls, urls.slice(0, 5));
});

test('otherwise the error quotes the first 200 characters', () => {
  const prose = 'z'.repeat(10) + ' plain words';
  assert.throws(() => readModelJson(prose, null), (e) => e instanceof LlmError && e.message === t('api.error.llm.not-json', { text: prose }) && e.status === null);
});

test('property: every JSON object, cut anywhere after its first brace, reads or fails with LlmError only', () => {
  fc.assert(fc.property(fc.object({ maxDepth: 3 }), fc.nat(), (obj, cutAt) => {
    const s = JSON.stringify(obj);
    const cut = s.slice(0, 1 + (cutAt % s.length));
    try {
      const r = readModelJson(cut);
      return r.value !== null && typeof r.value === 'object';
    } catch (e) {
      return e instanceof LlmError;
    }
  }), { numRuns: 300 });
});

test('property: a whole object round-trips through fences and prose', () => {
  fc.assert(fc.property(fc.object({ maxDepth: 3 }), fc.constantFrom('', 'Sure. ', '```json\n'), (obj, pre) => {
    const r = readModelJson(pre + JSON.stringify(obj) + (pre.startsWith('```') ? '\n```' : ''));
    assert.deepEqual(r.value, JSON.parse(JSON.stringify(obj)));
    return r.truncated === false;
  }), { numRuns: 200 });
});

test('property: hostile text is bounded in time', () => {
  assert.equal(meetsBound(() => {
    const ms = timed(() => {
      try { readModelJson('{"a":' + '[1,'.repeat(20000)); } catch { /* an unreadable reply is an accepted outcome here */ }
    });
    return ms < 5000 ? '' : `${Math.round(ms)} ms`;
  }), '');
  assert.equal(stripFences('no fences'), 'no fences');
});

test('a fence marker inside a JSON string is never taken for a code fence', () => {
  assert.deepEqual(readModelJson('{"":{"```":0}}').value, { '': { '```': 0 } });
  assert.deepEqual(readModelJson('Sure. ```json\n{"a":"```"}\n```').value, { a: '```' });
  assert.deepEqual(readModelJson('Sure. {"":{"```":""}}').value, { '': { '```': '' } });
  assert.deepEqual(readModelJson('text ```{"a":1}```').value, { a: 1 });
});

test('property: an object fenced after prose, with fence markers in its strings, reads back whole', () => {
  fc.assert(fc.property(fc.dictionary(fc.string(), fc.constantFrom('```', '```json', 'x')), (obj) => {
    const r = readModelJson('Here it is: ```json\n' + JSON.stringify(obj) + '\n```');
    assert.deepEqual(r.value, obj);
  }), { numRuns: 300 });
});

test('property: a reply read as JSON is always an object, never a list, whatever list the model sends', () => {
  fc.assert(fc.property(fc.array(fc.jsonValue(), { maxLength: 4 }), fc.constantFrom(null, 'answer', 'pick'), fc.constantFrom('', '```json\n'), (list, kind, fence) => {
    const reply = fence + JSON.stringify(list) + (fence ? '\n```' : '');
    let r;
    try { r = readModelJson(reply, kind); } catch (e) { assert.ok(e instanceof LlmError); return; }
    assert.ok(r.value !== null && typeof r.value === 'object' && !Array.isArray(r.value), `${reply} read as ${JSON.stringify(r.value)}`);
  }), { numRuns: 300 });
});
