// The console's restart stops the server the way a signal does: jobs, pending writes and the
// store finish before the process exits, never the web server alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemApp, as } from './helpers/system-app.js';

test('the restart runs the whole shutdown before it exits', async () => {
  const order = [];
  const a = await systemApp({ env: { PROCESS_SUPERVISED: '1' }, exit: (c) => order.push('exit ' + c) });
  try {
    a.ctx.shutdown = async () => { await new Promise((res) => setTimeout(res, 30)); order.push('shutdown'); };
    const r = await a.inject({ method: 'POST', url: '/api/system/restart', headers: as(a, 'session') });
    assert.deepEqual(r.json(), { ok: true, restarting: true });
    for (let i = 0; i < 100 && !order.includes('exit 0'); i++) await new Promise((res) => setTimeout(res, 20));
    assert.deepEqual(order, ['shutdown', 'exit 0']);
  } finally { await a.app.close(); await a.store.close(); }
});
