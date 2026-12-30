import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicUrl } from '../src/services/public-url.js';

const A = 'https://a.example', B = 'https://b.example', C = 'https://c.example';
const memoryStore = (settings) => ({
  settings,
  async getSettings() { return { ...this.settings }; },
  async patchSettings(p) { for (const [k, v] of Object.entries(p)) { if (v === null) delete this.settings[k]; else this.settings[k] = String(v); } return { ...this.settings }; },
});
const start = async (raw, store) => {
  const s = createPublicUrl({ env: { PUBLIC_URL: raw }, store, settingsFile: { write: async () => ({ ok: false, code: 'no_file' }) } });
  await s.load();
  return s;
};

test('the most recent change wins over every sequence of configuration edits and screen saves', async () => {
  const store = memoryStore({});
  let s = await start(A, store);
  await s.save(B, { warn() {} });
  assert.equal(s.origin(), B, 'the screen save over A wins');
  s = await start(A, store);
  assert.equal(s.origin(), B, 'the configuration unchanged: the save stands');
  s = await start(C, store);
  assert.equal(s.origin(), C, 'the configuration changed: it wins');
  s = await start(A, store);
  assert.equal(s.origin(), A, 'the configuration changed back to the value the save was made over: it is still the most recent change');
  s = await start('', store);
  assert.equal(s.origin(), null);
});
