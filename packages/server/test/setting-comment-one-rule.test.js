// What a setting's value holds is decided in one place. The subjects are found
// by search: a module that takes a trailing comment off a value by a rule of
// its own fails the first case, and a module that uses the shared rule is held
// here against the configuration reader itself, over generated values, so that
// a value which is nothing but a comment is no value to every reader alike.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { sourceFiles, hits } from './helpers/source.js';
import { parseSetting, settingOf, withoutComment } from '../../core/src/config.js';
import { SETTINGS } from '../../core/src/config-table.js';
import { rawText, LLM_NAMES } from '../src/services/llm-env.js';

/** Every module found using the shared rule, with the reader measured below. */
const MEASURED = Object.freeze({
  'packages/server/src/services/llm-env.js': (name, raw) => rawText({ [name]: raw }, name),
});

const OWNS_THE_RULE = 'packages/core/src/config.js';
// A comment is taken off by a replace whose pattern runs from a hash mark to the end of the text or of a line.
const BY_HAND = /\.replace\(\/[^/\n]*#(?:\.\*|\[\^\\r\\n\]\*)/;

test('no module takes a trailing comment off a setting by a rule of its own', () => {
  const files = [...sourceFiles({ sub: 'src' }), ...sourceFiles({ sub: 'ui' })];
  assert.ok(files.length > 50, `${files.length} source files`);
  const owner = files.find((f) => f.path === OWNS_THE_RULE);
  assert.ok(owner && BY_HAND.test(owner.text), 'the shared rule is no longer written this way');
  const byHand = files.filter((f) => f.path !== OWNS_THE_RULE && BY_HAND.test(f.text));
  assert.deepEqual(byHand.map((f) => f.path), [], hits(byHand, BY_HAND).join('\n'));
});

test('every module using the shared rule is measured here', () => {
  const files = [...sourceFiles({ sub: 'src' }), ...sourceFiles({ sub: 'ui' })];
  const users = files.filter((f) => f.path !== OWNS_THE_RULE && /\bwithoutComment\b/.test(f.text));
  assert.ok(users.length >= 1, `${users.length} modules read a setting's value through the shared rule`);
  assert.deepEqual(users.filter((f) => !MEASURED[f.path]).map((f) => f.path), []);
});

test('a value that is nothing but a comment is no value, to every reader alike', () => {
  const named = SETTINGS.filter((s) => LLM_NAMES.includes(s.name)).map((s) => s.name);
  assert.ok(named.length >= 4, `${named.length} provider settings`);
  fc.assert(fc.property(fc.constantFrom(...named), fc.constantFrom('', ' ', 'openai', 'gpt-x', 'https://api.example/v1'),
    fc.constantFrom('', '#', '#x', '# not set', ' # note', '\t#note'), (name, value, comment) => {
      const raw = value + comment;
      const unset = withoutComment(raw) === '';
      // Only what the comment decides: a typed setting judges the rest of the value itself.
      if (unset) assert.equal(parseSetting(settingOf(name), raw).value, settingOf(name).def ?? null, `${name}=${raw}`);
      for (const read of Object.values(MEASURED)) assert.equal(read(name, raw) === '', unset, `${name}=${raw}`);
    }), { numRuns: 600 });
});
