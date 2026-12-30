// A save that writes the settings store and the settings file is all or none:
// a store that refuses the write leaves the spending ceiling and the settings
// file as they were.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { systemApp, as, tempDir } from './helpers/system-app.js';

const refuse = (store) => {
  const patch = store.patchSettings.bind(store);
  store.patchSettings = async () => { throw Object.assign(new Error('store down'), { code: 'ECONNRESET' }); };
  return () => { store.patchSettings = patch; };
};

test('the Limits save: a store refusing the visitor cap leaves the spending ceiling as it was', async () => {
  const a = await systemApp();
  try {
    const get = async () => (await a.inject({ url: '/api/limits', headers: as(a, 'read') })).json();
    const before = await get();
    const back = refuse(a.store);
    const r = await a.inject({ method: 'PUT', url: '/api/limits', headers: as(a, 'session'),
      payload: { spend: { amount: 9, window: 'month', currency: 'usd' }, questions_per_visitor: 25 } });
    back();
    assert.equal(r.statusCode, 500);
    const after = await get();
    assert.deepEqual(after.spend, before.spend);
    assert.deepEqual(after.questions_per_visitor, before.questions_per_visitor);
  } finally { await a.close(); }
});

test('the AI provider save: a store refusing the record leaves the settings file as it was', async () => {
  const dir = await tempDir();
  const f = join(dir, 'settings.env');
  await writeFile(f, '# AI provider\n# LLM_PROVIDER=\n');
  const a = await systemApp({ dir, env: { ENV_FILE: f } });
  try {
    const text = await readFile(f, 'utf8');
    const back = refuse(a.store);
    const r = await a.inject({ method: 'POST', url: '/api/llm/config', headers: as(a, 'session'),
      payload: { primary: { provider: 'openai', model: 'model-a', base_url: '', cf_account_id: '', api_key: 'sk-example-000009', keep_key: true } } });
    back();
    assert.equal(r.statusCode, 500);
    assert.equal(await readFile(f, 'utf8'), text, 'the settings file changed');
  } finally { await a.close(); }
});

/** The settings file of an app made slow for its first write: the first save is overtaken by the second. */
async function slowFirstWrite(a) {
  const { servicesOf } = await import('../src/services/index.js');
  const sv = servicesOf(a.ctx);
  const write = sv.settingsFile.write.bind(sv.settingsFile);
  let first = true;
  sv.settingsFile.write = async (values) => {
    if (first) { first = false; await new Promise((r) => setTimeout(r, 150)); }
    return write(values);
  };
  return sv;
}

test('two ceiling saves at once leave the stored ceiling and the settings file naming the same ceiling', async () => {
  const dir = await tempDir();
  const f = join(dir, 'settings.env');
  await writeFile(f, '# Limits\n# SPEND_LIMIT=\n');
  const a = await systemApp({ dir, env: { ENV_FILE: f } });
  try {
    await slowFirstWrite(a);
    const put = (amount) => a.inject({ method: 'PUT', url: '/api/limits', headers: as(a, 'session'), payload: { spend: { amount, window: 'day', currency: 'USD' } } });
    const [r1, r2] = await Promise.all([put(3), put(7)]);
    assert.equal(r1.statusCode, 200);
    assert.equal(r2.statusCode, 200);
    const stored = (await a.inject({ url: '/api/limits', headers: as(a, 'read') })).json().spend;
    const inFile = /^SPEND_LIMIT=(.*)$/m.exec(await readFile(f, 'utf8'))?.[1];
    assert.equal(Number(inFile), Number(stored.limit ?? stored.amount), `file ${inFile}, store ${JSON.stringify(stored)}`);
  } finally { await a.close(); }
});

test('two AI provider saves at once keep the record of every name the file saves over', async () => {
  const dir = await tempDir();
  const f = join(dir, 'settings.env');
  await writeFile(f, '# AI provider\n# LLM_PROVIDER=\n');
  const a = await systemApp({ dir, env: { ENV_FILE: f } });
  try {
    const sv = await slowFirstWrite(a);
    const { readOver, OVER_SETTING } = await import('../src/services/llm-env.js');
    const save = (model) => a.inject({ method: 'POST', url: '/api/llm/config', headers: as(a, 'session'),
      payload: { primary: { provider: 'openai', model, base_url: '', cf_account_id: '', api_key: 'sk-example-000009', keep_key: false } } });
    const [r1, r2] = await Promise.all([save('model-a'), save('model-b')]);
    assert.equal(r1.statusCode, 200);
    assert.equal(r2.statusCode, 200);
    const text = await readFile(f, 'utf8');
    const over = readOver(await sv.spendStore.settingGet(OVER_SETTING));
    for (const m of text.matchAll(/^(LLM_\w+)=/gm)) assert.ok(over.has(m[1]), `${m[1]} is in the file but not in the record`);
    assert.match(text, /^LLM_MODEL=model-b$/m);
  } finally { await a.close(); }
});

test('a Limits save that fails and puts its settings back never puts back over another save made meanwhile', async () => {
  const a = await systemApp();
  try {
    const { servicesOf } = await import('../src/services/index.js');
    const sv = servicesOf(a.ctx);
    const get = sv.spendStore.settingGet.bind(sv.spendStore);
    let first = true;
    // The first ceiling save is slow and then fails: its settings go back after the second save is in.
    sv.spendStore.settingGet = async (name) => {
      if (first) { first = false; await new Promise((r) => setTimeout(r, 150)); throw Object.assign(new Error('store down'), { code: 'ECONNRESET' }); }
      return get(name);
    };
    const put = (payload) => a.inject({ method: 'PUT', url: '/api/limits', headers: as(a, 'session'), payload });
    const failing = put({ spend: { amount: 9, window: 'day', currency: 'USD' }, questions_per_visitor: 5 });
    await new Promise((r) => setTimeout(r, 30));
    const [r1, r2] = await Promise.all([failing, put({ questions_per_visitor: 7 })]);
    assert.equal(r1.statusCode, 500);
    assert.equal(r2.statusCode, 200);
    const after = (await a.inject({ url: '/api/limits', headers: as(a, 'read') })).json();
    assert.equal(after.questions_per_visitor, 7, JSON.stringify(after));
  } finally { await a.close(); }
});
