// Two saves of the same setting, sent at once, leave the store and the value the
// server answers with holding the same address: the save that is stored last is
// the one in memory. Every setting whose service keeps a copy is driven.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { createPublicUrl } from '../../../packages/server/src/services/public-url.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BAKERY = 'https://www.bakery.example';
const log = { warn() {} };

/**
 * A store whose write takes a moment, as a database on a disk does: the second
 * save of a pair reaches it while the first is still being carried out.
 * @param {number[]} delays the pause of each patch, in order
 */
function slowStore(delays) {
  const settings = {};
  let n = 0;
  return {
    settings,
    async getSettings() { return { ...settings }; },
    async patchSettings(fields) {
      const wait = delays[n++] ?? 0;
      await new Promise((ok) => setTimeout(ok, wait));
      Object.assign(settings, fields);
    },
  };
}

/** A settings file whose write takes the pause given for each call in turn, and keeps what it was given. */
function fileThatTakes(...pauses) {
  let n = 0;
  const written = [];
  return {
    written,
    async write(fields) {
      const wait = pauses[n] ?? pauses[pauses.length - 1] ?? 0;
      n += 1;
      if (wait) await new Promise((ok) => setTimeout(ok, wait));
      written.push(fields.PUBLIC_URL);
      return { ok: true };
    },
  };
}
const lastWritten = (f) => f.written[f.written.length - 1];

test('of two saves sent at once, the address in memory is the one the store holds', async () => {
  // The bakery's own address is saved, then the shop's a moment later: the first
  // save's write to the settings file is the slower of the two.
  const store = slowStore([0, 0, 0, 0, 0, 0]);
  const file = fileThatTakes(60, 0);
  let inMemory = null;
  const service = createPublicUrl({ env: {}, settingsFile: file, store, onChange: (o) => { inMemory = o; } });
  await Promise.all([service.save(BAKERY, log), service.save('https://shop.bakery.example', log)]);
  assert.equal(inMemory, store.settings.public_url,
    `the address in memory (${inMemory}) is not the address stored (${store.settings.public_url})`);
  assert.equal(service.origin(), store.settings.public_url, 'the address the server answers with is not the address stored');
  assert.equal(lastWritten(file), store.settings.public_url,
    `the settings file was left holding ${lastWritten(file)} and the store ${store.settings.public_url}`);
  assert.equal(store.settings.public_url_over, store.settings.public_url,
    `the value saved over was left as ${store.settings.public_url_over}, which the next start reads as a change and forgets the save`);
});

test('any number of saves at once leave the store and the value in memory in step', async () => {
  await fc.assert(fc.asyncProperty(
    fc.array(fc.integer({ min: 0, max: 40 }), { minLength: 2, maxLength: 5 }),
    fc.array(fc.integer({ min: 0, max: 20 }), { minLength: 4, maxLength: 12 }),
    async (saves, delays) => {
      const store = slowStore(delays);
      const file = fileThatTakes(...saves);
      let inMemory = null;
      const service = createPublicUrl({ env: {}, settingsFile: file, store, onChange: (o) => { inMemory = o; } });
      await Promise.all(saves.map((n, i) => service.save(`https://s${i}-${n}.bakery.example`, log)));
      assert.equal(inMemory, store.settings.public_url, 'a save left the address in memory and the address stored disagreeing');
      assert.equal(service.origin(), store.settings.public_url, 'a save left the answered address and the address stored disagreeing');
      assert.equal(lastWritten(file), store.settings.public_url, 'a save left the settings file and the store disagreeing');
      assert.equal(store.settings.public_url_over, store.settings.public_url, 'a save left a value saved over that the next start reads as a change');
    },
  ), { numRuns: 25 });
});

test('one save at a time still goes through, and the last one wins', async () => {
  const store = slowStore([]);
  const file = fileThatTakes(0, 0);
  let inMemory = null;
  const service = createPublicUrl({ env: {}, settingsFile: file, store, onChange: (o) => { inMemory = o; } });
  await service.save(BAKERY, log);
  assert.equal(inMemory, BAKERY, 'a save reaches the value in memory');
  await service.save('https://shop.bakery.example', log);
  assert.equal(inMemory, 'https://shop.bakery.example', 'a later save replaces an earlier one');
  assert.equal(store.settings.public_url, 'https://shop.bakery.example');
  assert.equal(lastWritten(file), 'https://shop.bakery.example', 'a save reaches the settings file');
});

test('every service that writes a setting and keeps a copy of it runs its saves one at a time', () => {
  const bad = [];
  const dir = join(ROOT, 'packages/server/src/services');
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.js')) continue;
    const text = readFileSync(join(dir, name), 'utf8');
    const path = relative(ROOT, join(dir, name)).split('\\').join('/');
    // A service that stores a setting and then sets its own copy of it is a service
    // whose two saves can cross: the copy must be set under the same turn as the write.
    const writes = /patchSettings\(|settingSet\(|quotaSet\(/.test(text) || /\.write\(/.test(text);
    // A copy is kept by assignment or by defining the property on a running configuration.
    const keeps = /state\.\w+ = /.test(text) || /Object\.defineProperty\(\s*sv\.\w+/.test(text);
    if (writes && keeps && !/withSiteLock|inTurn\(/.test(text)) bad.push(path);
  }
  assert.deepEqual(bad, [], 'a service stores a setting and keeps its own copy without running its saves one at a time');
});
