// The Server Address in force is the one named by the most recent change,
// whatever the order of configuration edits and System screen saves, and a
// configuration value returning to what it was before a save never revives that
// save. The sequences are stated as a property over values the case makes
// itself, and both outcomes of writing the settings file are driven.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createPublicUrl } from '../src/services/public-url.js';
import { originOf } from '../src/config/server-address.js';

const ORIGINS = ['https://a.example', 'https://b.example', 'http://c.example:8080'];
const RAWS = [...ORIGINS, '', 'not-an-address'];
const ACTION = fc.oneof(
  fc.constantFrom(...RAWS).map((raw) => ({ start: raw })),
  fc.constantFrom(...ORIGINS).map((origin) => ({ save: origin })),
);

const memoryStore = (settings) => ({
  settings,
  async getSettings() { return { ...this.settings }; },
  async patchSettings(p) {
    for (const [k, v] of Object.entries(p)) { if (v === null) delete this.settings[k]; else this.settings[k] = String(v); }
    return { ...this.settings };
  },
});

/**
 * Drive one sequence of starts and saves against one outcome of the settings file.
 * @param {{start?:string, save?:string}[]} actions @param {boolean} fileWrites
 */
async function drive(actions, fileWrites) {
  const store = memoryStore({});
  const settingsFile = { write: async () => (fileWrites ? { ok: true } : { ok: false, code: 'no_file' }) };
  let service = null;
  let prevRaw = null, saved = null, savedOver = null, cancelled = false;
  const marks = { saveStood: 0, configWon: 0, returned: 0 };

  for (const a of actions) {
    if (a.start !== undefined) {
      if (prevRaw !== null && a.start !== prevRaw && a.start !== '') {
        if (saved !== null) cancelled = true;
        saved = null;
      }
      if (cancelled && savedOver !== null && a.start === savedOver) marks.returned += 1;
      prevRaw = a.start;
      service = createPublicUrl({ env: { PUBLIC_URL: a.start }, store, settingsFile });
      await service.load();
    } else {
      assert.equal(await service.save(a.save, { warn() {} }), fileWrites ? 'ok' : 'no_file');
      savedOver = prevRaw;
      saved = a.save;
      cancelled = false;
      if (fileWrites) prevRaw = a.save;
    }
    const expected = saved !== null ? saved : originOf(prevRaw);
    if (saved !== null) marks.saveStood += 1; else marks.configWon += 1;
    assert.equal(service.origin(), expected, `${JSON.stringify(actions)} (file writes: ${fileWrites})`);
  }
  return marks;
}

test('property: the most recent change names the Server Address, over every sequence of configuration edits and screen saves', async () => {
  const total = { saveStood: 0, configWon: 0, returned: 0 };
  for (const fileWrites of [false, true]) {
    await fc.assert(fc.asyncProperty(fc.constantFrom(...RAWS), fc.array(ACTION, { minLength: 1, maxLength: 8 }), async (first, rest) => {
      const marks = await drive([{ start: first }, ...rest], fileWrites);
      for (const k of Object.keys(total)) total[k] += marks[k];
    }), { numRuns: 300 });
  }
  assert.ok(total.saveStood > 50, `no save stood (${total.saveStood})`);
  assert.ok(total.configWon > 50, `the configuration never won (${total.configWon})`);
  assert.ok(total.returned > 10, `no configuration value returned to the value a save was made over (${total.returned})`);
});

test('a configuration value removed and then set back to what a save was made over leaves the configuration in force', async () => {
  const store = memoryStore({});
  const settingsFile = { write: async () => ({ ok: false, code: 'no_file' }) };
  const start = async (raw) => { const s = createPublicUrl({ env: { PUBLIC_URL: raw }, store, settingsFile }); await s.load(); return s; };
  const first = await start('https://a.example');
  assert.equal(await first.save('https://b.example', { warn() {} }), 'no_file');
  assert.equal(first.origin(), 'https://b.example', 'the save is the most recent change');
  assert.equal((await start('https://a.example')).origin(), 'https://b.example', 'the configuration is unchanged: the save stands');
  assert.equal((await start('')).origin(), 'https://b.example', 'the configuration names nothing: the save stands');
  assert.equal((await start('https://a.example')).origin(), 'https://a.example', 'the configuration names an address again: it is the most recent change');
});

test('a configuration value changed and then set back to what a save was made over leaves the configuration in force', async () => {
  const store = memoryStore({});
  const settingsFile = { write: async () => ({ ok: false, code: 'no_file' }) };
  const start = async (raw) => { const s = createPublicUrl({ env: { PUBLIC_URL: raw }, store, settingsFile }); await s.load(); return s; };
  const first = await start('https://a.example');
  assert.equal(await first.save('https://b.example', { warn() {} }), 'no_file');
  assert.equal((await start('http://c.example:8080')).origin(), 'http://c.example:8080', 'the configuration changed: it is the most recent change');
  assert.equal((await start('https://a.example')).origin(), 'https://a.example', 'the configuration names the earlier value again: it is still the most recent change');
});
