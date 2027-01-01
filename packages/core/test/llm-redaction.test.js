import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { withoutKeys, redactedCut } from '../src/text.js';
import { specimens, secretPart, rand } from './llm-fakes.js';

test('withoutKeys removes a specimen of every vendor shape', () => {
  for (const [name, spec] of Object.entries(specimens())) {
    const contexts = [
      spec,
      `error: invalid key ${spec} supplied`,
      JSON.stringify({ error: { message: `Incorrect API key provided: ${spec}` } }),
      `{"api_key":"${spec}"}`,
      `Authorization: ${spec.startsWith('Bea') ? spec : `Bearer ${spec}`}`,
      `x-api-key=${spec}&b=1`,
    ];
    for (const c of contexts) {
      const out = withoutKeys(c);
      assert.ok(!out.includes(secretPart(spec)), `${name} survived in: ${out}`);
    }
  }
});

test('withoutKeys keeps ordinary error text readable', () => {
  assert.equal(withoutKeys('The price list answered 404.'), 'The price list answered 404.');
  assert.equal(withoutKeys('OpenAI 429: Rate limit reached for requests'), 'OpenAI 429: Rate limit reached for requests');
});

test('withoutKeys applies the specified generic rules', () => {
  assert.equal(withoutKeys('a ab**cd b'), 'a [redacted] b');
  assert.match(withoutKeys('token_abcdef1'), /^\[redacted\]$/);
  assert.equal(withoutKeys(`x ${rand(24)} y`), 'x [redacted] y');
});

test('property: any 24+ run of key characters is redacted wherever it sits', () => {
  const keyChars = fc.constantFrom(...'abcXYZ019_-'.split(''));
  fc.assert(fc.property(fc.string(), fc.array(keyChars, { minLength: 24, maxLength: 80 }), fc.string(), (pre, k, post) => {
    const key = k.join('');
    const out = withoutKeys(`${pre} ${key} ${post}`);
    return !out.includes(key);
  }));
});

test('property: withoutKeys is idempotent and never throws', () => {
  fc.assert(fc.property(fc.string({ maxLength: 500 }), (s) => {
    const once = withoutKeys(s);
    return withoutKeys(once) === once;
  }));
  assert.equal(withoutKeys(null), '');
  assert.equal(withoutKeys(undefined), '');
});

test('redactedCut redacts before cutting, so a cut never exposes half a key', () => {
  const spec = specimens().openai;
  const out = redactedCut(`${'x '.repeat(5)}${spec}`, 14);
  assert.ok(!out.includes(spec.slice(0, 8)));
});

test('model names survive redaction; credential-shaped runs and UUIDs do not', async () => {
  const { withoutKeys } = await import('../src/text.js');
  for (const m of ['claude-3-5-sonnet-20241022', 'llama-4-scout-17b-16e-instruct', 'gpt-4o-mini-2024-07-18-preview']) {
    assert.ok(withoutKeys(`model ${m} not found`).includes(m), m);
  }
  for (const s of [['sk', 'ant', 'api03', 'AbCdEfGhIjKlMnOpQrStUvWx'].join('-'), 'AbCdEfGhIjKlMnOpQrStUvWxYz012345', 'abcdefghijklmnopqrstuvwxyz0123',
    '0f8fad5b-d9cb-469f-a165-70867728950e', 'abc_def-ghi-jkl-mnopqrstuvwxyz']) {
    assert.ok(!withoutKeys(`key ${s} here`).includes(s), s);
  }
});

test('the user and password an address carries are redacted, the scheme and the host kept', () => {
  assert.equal(withoutKeys('fetch failed: https://svc:hunter2@llm.internal/v1'), 'fetch failed: https://[redacted]@llm.internal/v1');
  assert.equal(withoutKeys('postgres://everyreply:pw@db:5432/er'), 'postgres://[redacted]@db:5432/er');
  fc.assert(fc.property(fc.stringMatching(/^[a-z0-9]{1,12}$/), fc.stringMatching(/^[A-Za-z0-9!$%]{1,20}$/), (user, pass) => {
    const out = withoutKeys(`error at https://${user}:${pass}@llm.example.com/v1 now`);
    assert.ok(!out.includes(`${user}:${pass}@`), out);
    assert.ok(out.includes('@llm.example.com/v1'), out);
  }));
});

