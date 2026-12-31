// The sidebar's Chat security mark and the Chat security screen agree on whether visitors are
// blocked: a muted fault is blocking on neither.
import './helpers/browser-modules.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const name = String(url);
  if (!name.startsWith('file:')) return realFetch(url, init);
  const asked = fileURLToPath(new URL(name));
  const path = asked.endsWith('strings.json') ? fileURLToPath(new URL('../../core/strings.json', import.meta.url)) : asked;
  return new Response(await readFile(path), { status: 200, headers: { 'content-type': 'application/json' } });
};
const { tsPhase } = await import('../ui/console/shell/readouts.js');
const { statusOf } = await import('../ui/console/screens/security-result.js');
globalThis.fetch = realFetch;

test('property: the sidebar shows visitors blocked exactly when the Chat security screen does', () => {
  fc.assert(fc.property(fc.boolean(), fc.boolean(), fc.option(fc.constant('2026-12-31T10:00:00Z')), (blocking, muted, provedAt) => {
    const d = { enabled: true, site_key: '0x4AAAAAAA', secret_set: true, degraded: false, proved_at: provedAt,
      fault: { code: 'invalid-input-secret', host: 'www.bakery.example', at: 1 }, blocking, muted };
    assert.equal(tsPhase(d) === 'blocked', statusOf(d, {}) === 'blocked', JSON.stringify({ blocking, muted }));
  }));
});
