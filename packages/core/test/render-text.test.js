import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTextRenderer, textRenderBody } from '../src/render-text.js';
import { ReadError, READ_CODES } from '../src/read-error.js';

const config = { CF_ACCOUNT_ID: 'acct0001', CF_BROWSER_TOKEN: 'token-not-a-real-credential' };
const ok = (html) => new Response(JSON.stringify({ success: true, result: html }), { status: 200 });

test('in obey mode robots.txt is checked before any render, and a refusal renders nothing', async () => {
  let calls = 0;
  const r = createTextRenderer({ config, providerFetch: async () => { calls += 1; return ok('<a href="/">x</a>'); },
    checkRobots: async () => { throw new ReadError(READ_CODES.ROBOTS_DISALLOWED, {}); } });
  await assert.rejects(r.render('https://shop.example.com/', { robots: 'obey' }), (e) => e.code === READ_CODES.ROBOTS_DISALLOWED);
  assert.equal(calls, 0);
  assert.equal(await r.render('https://shop.example.com/', { robots: 'warn' }), '<a href="/">x</a>');
});

test('a question render is one attempt; the home render retries up to three times', async () => {
  let calls = 0;
  const r = createTextRenderer({ config, checkRobots: async () => ({}), providerFetch: async () => { calls += 1; return new Response('', { status: 502 }); } });
  assert.equal(await r.render('https://shop.example.com/'), null);
  assert.equal(calls, 1);
  calls = 0;
  assert.equal(await r.render('https://shop.example.com/', { attempts: 3, timeoutMs: 30000 }), null);
  assert.equal(calls, 3);
});

test('without credentials nothing is rendered; another provider key is never sent to the renderer', async () => {
  const r = createTextRenderer({ config: { CF_ACCOUNT_ID: 'acct0001', LLM_FALLBACK_PROVIDER: 'openai', LLM_FALLBACK_API_KEY: 'x' },
    checkRobots: async () => ({}), providerFetch: async () => { throw new Error('must not be called'); } });
  assert.equal(r.configured, false);
  assert.equal(await r.render('https://shop.example.com/'), null);
});

test('a reply without success:true and a string result is nothing; the selector wait never exceeds 25 s', async () => {
  const r = createTextRenderer({ config, checkRobots: async () => ({}), providerFetch: async () => new Response('{"success":false}', { status: 200 }) });
  assert.equal(await r.render('https://shop.example.com/'), null);
  assert.equal(textRenderBody('https://shop.example.com/', 30000).waitForSelector.timeout, 25000);
  assert.equal(textRenderBody('https://shop.example.com/', 8000).waitForSelector.timeout, 8000);
});
