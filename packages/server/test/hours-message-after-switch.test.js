// The closed message saved after another site is opened carries the saved site's own schedule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('../ui/console/screens/hours.js', import.meta.url), 'utf8');

test('the message save takes its schedule from the saved site, never from the screen alone', () => {
  const save = text.slice(text.indexOf('const saveMessage'), text.indexOf('function setMode'));
  assert.match(save, /drafts\.get\(scope\.site\) \?\? \(record \? draftFrom\(record\) : null\)/);
  assert.doesNotMatch(save, /let h = null;/);
  assert.match(text, /drafts\.set\(scope\.site, structuredClone\(st\.hours\)\)/);
  assert.match(text, /if \(draft\) drafts\.set\(scope\.site, structuredClone\(draft\)\)/);
});

test('the stored-bytes sum casts a size only inside the branch that found a number', () => {
  const pg = readFileSync(new URL('../src/store/pg-store-content.js', import.meta.url), 'utf8');
  assert.doesNotMatch(pg, /= 'number' AND \(attachment->>'size'\)::numeric/);
});

test('a schedule save that runs after another site is opened sends the message last stored for its own site', () => {
  const change = text.slice(text.indexOf('function change('), text.indexOf('const saveMessage'));
  // Read outside the paint: the paint does not run once another site is open.
  assert.match(change, /let h = draft, message = storedMessages\.has\(scope\.site\) \? storedMessages\.get\(scope\.site\) : draftMessage;/);
  assert.doesNotMatch(text, /let storedMessage\b/, 'one stored message for the whole page');
  const read = text.slice(text.indexOf('async function read('), text.indexOf('function body('));
  assert.match(read, /storedMessages\.delete\(scope\.site\)/, 'opening a site forgets only its own stored message');
  assert.doesNotMatch(read, /storedMessages\.clear\(\)/);
  const save = text.slice(text.indexOf('const saveMessage'), text.indexOf('function setMode'));
  assert.match(save, /storedMessages\.set\(scope\.site, text\)/);
});
