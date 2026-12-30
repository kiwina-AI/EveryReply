// A provider setting reads the same through every reader: a value that is
// nothing but a comment is no value, wherever it is read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { rawText } from '../src/services/llm-env.js';
import { parseSetting, settingOf } from '../../core/src/config.js';

test('the raw provider text and the parsed setting agree on what is a comment', () => {
  fc.assert(fc.property(fc.constantFrom('LLM_PROVIDER', 'LLM_MODEL', 'LLM_BASE_URL', 'LLM_FALLBACK_MODEL'),
    fc.constantFrom('', ' ', 'openai', 'gpt-x'), fc.constantFrom('', '# not set', ' # note', '#x'), (name, value, comment) => {
      const raw = value + comment;
      const parsed = parseSetting(settingOf(name), raw);
      const text = rawText({ [name]: raw }, name);
      const unset = value.trim() === '';
      assert.equal(text === '', unset, `${name}=${raw}: raw text`);
      if (unset) assert.equal(parsed.value, settingOf(name).def ?? null, `${name}=${raw}: parsed`);
    }));
  assert.equal(rawText({ LLM_PROVIDER: '# not set' }, 'LLM_PROVIDER'), '');
});
