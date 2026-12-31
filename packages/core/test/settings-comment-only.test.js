// A settings value that holds nothing but a comment is no value: the setting
// reads as unset, whatever the setting is. The settings are taken from the
// product's own table, so a setting added later joins the subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { readConfig } from '../src/config.js';
import { SETTINGS } from '../src/config-table.js';

const SOURCE = readFileSync(new URL('../src/config.js', import.meta.url), 'utf8');
const BASE = { JSON_STORE_PATH: '/nonexistent/store.json' };

/** The environment this case drives, with the setting under test left out of it. @param {string} name */
function without(name) {
  const env = { ...BASE };
  delete env[name];
  return env;
}

/** The rule that removes a comment, read from the module's own source. */
test('the settings reader removes a comment by one rule', () => {
  const rules = [...SOURCE.matchAll(/replace\(\/[^/\n]*#[^/\n]*\/[a-z]*,[^)\n]*\)/g)].map((m) => m[0]);
  assert.equal(rules.length, 1, `comment rules found: ${rules.join(' | ')}`);
});

/** Every setting the table declares, with the names of the ones a comment may carry. */
const NAMES = SETTINGS.map((s) => s.name);
const COMMENTABLE = SETTINGS.filter((s) => /^(LLM_|CF_ACCOUNT_ID$|CF_API_TOKEN$|CF_BROWSER_|LLM_FALLBACK_)/.test(s.name) || !s.secret);

test('the table is read and the settings a comment may carry are the subjects', () => {
  assert.ok(NAMES.length >= 30, `${NAMES.length} settings declared`);
  assert.ok(COMMENTABLE.length >= 20, `${COMMENTABLE.length} settings may carry a comment`);
});

const COMMENT_ONLY = ['# not set', '#not set', ' # not set', '#', ' #', '# 020-7946-0123', '  # choose later  '];

test('a value that is only a comment leaves every setting at its default', () => {
  for (const s of COMMENTABLE) {
    const absent = readConfig(without(s.name)).config[s.name];
    for (const written of COMMENT_ONLY) {
      const { config } = readConfig({ ...without(s.name), [s.name]: written });
      assert.deepEqual(config[s.name], absent, `${s.name} written as ${JSON.stringify(written)} reads as ${JSON.stringify(config[s.name])}`);
    }
  }
});

test('property: a value whose text begins with a hash mark leaves every setting a comment may carry at its default', () => {
  // The forms are generated, never chosen: whitespace of any kind before the
  // hash mark, any comment after it, and whitespace after that.
  const space = fc.stringMatching(/^[ \t]{0,4}$/);
  const comment = fc.stringMatching(/^[A-Za-z0-9 .,:/?=&_@%+-]{0,30}$/);
  const names = fc.constantFrom(...COMMENTABLE.map((s) => s.name));
  let drove = 0;
  fc.assert(fc.property(names, space, comment, space, (name, before, body, after) => {
    const written = `${before}#${body}${after}`;
    const absent = readConfig(without(name)).config[name];
    const { config } = readConfig({ ...without(name), [name]: written });
    drove += 1;
    assert.deepEqual(config[name], absent, `${name} written as ${JSON.stringify(written)} reads as ${JSON.stringify(config[name])}`);
  }), { numRuns: 600 });
  assert.ok(drove >= 600, `${drove} values driven`);
});

test('property: a value followed by a comment keeps the value, whatever the comment says', () => {
  const value = fc.stringMatching(/^[A-Za-z0-9._-]{1,20}$/);
  const comment = fc.stringMatching(/^[A-Za-z0-9 .,:/?=&_@%+-]{0,30}$/);
  fc.assert(fc.property(value, fc.stringMatching(/^[ \t]{1,4}$/), comment, (text, gap, body) => {
    const { config } = readConfig({ ...BASE, LLM_MODEL: `${text}${gap}#${body}` });
    assert.equal(config.LLM_MODEL, text, `the value ${JSON.stringify(text)} was not kept`);
  }), { numRuns: 400 });
});

test('a value with a comment after it keeps the value, and a value holding a hash mark inside it is kept whole', () => {
  const { config } = readConfig({ ...BASE, LLM_MODEL: 'gpt-4o-mini # the cheap one' });
  assert.equal(config.LLM_MODEL, 'gpt-4o-mini');
  const inside = readConfig({ ...BASE, LLM_MODEL: 'model#1' }).config;
  assert.equal(inside.LLM_MODEL, 'model#1', 'a hash mark inside a value is part of the value');
});

test('a setting a comment can never carry is read whole', () => {
  const secrets = SETTINGS.filter((s) => s.secret && !COMMENTABLE.includes(s));
  assert.ok(secrets.length >= 1, `${secrets.length} settings take their value whole`);
  for (const s of secrets.slice(0, 5)) {
    const { config } = readConfig({ ...BASE, [s.name]: 'p@ss # word' });
    if (s.type === 'text') assert.equal(config[s.name], 'p@ss # word', `${s.name} lost part of its value`);
  }
});

test('the renderer is configured by the shared settings when a browser setting holds only a comment', async () => {
  const { renderCredentials } = await import('../src/render.js');
  const token = 't'.repeat(20);
  const good = readConfig({ ...BASE, CF_ACCOUNT_ID: 'acc0123', CF_API_TOKEN: token }).config;
  assert.deepEqual(renderCredentials(good), { account: 'acc0123', token });
  for (const written of COMMENT_ONLY) {
    const a = readConfig({ ...BASE, CF_BROWSER_ACCOUNT_ID: written, CF_ACCOUNT_ID: 'acc0123', CF_API_TOKEN: token }).config;
    assert.deepEqual(renderCredentials(a), { account: 'acc0123', token }, `CF_BROWSER_ACCOUNT_ID written as ${JSON.stringify(written)}`);
    const b = readConfig({ ...BASE, CF_BROWSER_TOKEN: written, CF_ACCOUNT_ID: 'acc0123', CF_API_TOKEN: token }).config;
    assert.deepEqual(renderCredentials(b), { account: 'acc0123', token }, `CF_BROWSER_TOKEN written as ${JSON.stringify(written)}`);
  }
});

test('property: a value written over several lines loses the comment of every line', async () => {
  const { withoutComment } = await import('../src/config.js');
  const word = fc.stringMatching(/^[a-z0-9.:/_-]{1,12}$/);
  const note = fc.stringMatching(/^[a-zA-Z0-9 .,#-]{0,20}$/);
  fc.assert(fc.property(fc.array(fc.tuple(word, note), { minLength: 2, maxLength: 5 }), (lines) => {
    const text = lines.map(([w, n]) => `${w} # ${n}`).join('\n');
    assert.equal(withoutComment(text), lines.map(([w]) => w).join('\n'));
    assert.ok(!withoutComment(text).includes('#'));
  }));
  assert.equal(withoutComment('# note\n# another'), '');
});
