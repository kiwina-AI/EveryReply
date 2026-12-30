// A configuration value saved over is kept cut to its bound, and every place
// that compares it against the configuration cuts the same way: the operator's
// saved address survives a configuration value longer than the bound.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import fc from 'fast-check';
import { createPublicUrl } from '../../../packages/server/src/services/public-url.js';
import { RAW_OVER_MAX } from '../../../packages/server/src/config/server-address.js';
import { cutText } from '../../../packages/core/src/cut.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const KIWINA = 'https://er.kiwina.ai';

/** A store holding the settings of one installation. */
function settingsStore(initial) {
  const s = { ...initial };
  return { patched: [], async getSettings() { return { ...s }; }, async patchSettings(p) { this.patched.push(p); Object.assign(s, p); } };
}

/** The service at start with a configured address and a saved one. */
async function atStart(raw, saved) {
  const store = settingsStore({ public_url: saved, public_url_over: cutText(raw, RAW_OVER_MAX) });
  let origin = 'unset';
  const svc = createPublicUrl({ env: { PUBLIC_URL: raw }, settingsFile: { write: async () => ({ ok: true }) }, store, onChange: (o) => { origin = o; } });
  await svc.view();
  return { origin, store };
}

test('a configured address longer than the bound keeps the saved address at start', async () => {
  const raw = 'https://configured.example/' + 'x'.repeat(RAW_OVER_MAX);
  const { origin, store } = await atStart(raw, KIWINA);
  assert.equal(origin, KIWINA, 'a long configured address dropped the saved address at start');
  assert.deepEqual(store.patched, [], 'the saved address was forgotten at start');
});

test('the saved address survives every configured length', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 20, max: RAW_OVER_MAX * 2 + 50 }), async (len) => {
    const raw = ('https://configured.example/' + 'x'.repeat(RAW_OVER_MAX * 2 + 60)).slice(0, len);
    const { origin } = await atStart(raw, KIWINA);
    assert.equal(origin, KIWINA, `a configured address of ${len} characters dropped the saved address`);
  }), { numRuns: 60 });
});

test('a configured address that really changed still puts the configuration in force', async () => {
  const store = settingsStore({ public_url: KIWINA, public_url_over: 'https://old.example' });
  let origin = 'unset';
  const svc = createPublicUrl({ env: { PUBLIC_URL: 'https://new.example' }, settingsFile: { write: async () => ({ ok: true }) }, store, onChange: (o) => { origin = o; } });
  await svc.view();
  assert.equal(origin, 'https://new.example', 'a changed configuration value puts the configuration in force');
});

test('every comparison against the value saved over cuts it the same way', () => {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  walk(join(ROOT, 'packages', 'server', 'src'));
  const bad = [];
  for (const m of out) {
    for (const line of m.text.split('\n')) {
      // One comparison at a time: the configuration value against the value stored cut.
      for (const part of line.split('&&')) {
        if (!/[=!]==/.test(part) || !/\b(?:state|s)\.over\b/.test(part) || !/\b(?:state|s)\.raw\b/.test(part)) continue;
        if (!/cutText\(/.test(part)) bad.push(`${m.path}: ${part.trim().slice(0, 100)}`);
      }
    }
  }
  assert.deepEqual(bad, [], 'a configuration value is compared whole against the value stored cut');
});
