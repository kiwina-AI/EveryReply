// A step taken after an answer is decided - bookkeeping, a sweep, a read that
// only shapes wording - never changes what the visitor is told. Every such step
// in the server's source is found by search.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { answerApp, askAs, multipart } from '../../../packages/server/test/helpers/answer-app.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);

/** Every module of the server's source, found by search. */
function modules() {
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
  return out;
}

test('every bookkeeping step of the Try feature is taken under the guard', () => {
  const all = modules();
  const calls = [];
  for (const m of all) {
    for (const hit of m.text.matchAll(/tryFeature[?.]*\.after\w*\(/g)) {
      const before = m.text.slice(Math.max(0, hit.index - 120), hit.index);
      calls.push({ where: `${m.path}: ${m.text.slice(0, hit.index).split('\n').length}`, guarded: /afterAnswer\('[^']*',\s*\(\)\s*=>\s*(?:await\s+)?[\w.?]*$/.test(before) });
    }
  }
  assert.ok(calls.length >= 2, `${calls.length} bookkeeping steps of the Try feature`);
  assert.deepEqual(calls.filter((c) => !c.guarded).map((c) => `${c.where}: a step after the answer can take the answer away`), [],
    'a bookkeeping step after an answer is taken without the guard');
});

test('a bookkeeping fault on the refusal path leaves the refusal as it was', async () => {
  const a = await answerApp();
  try {
    // The bakery's own site, read and indexed, offered as a demonstration.
    await a.store.updateTenant(a.site.id, { expires_at: new Date(Date.now() + 3_600_000).toISOString() });
    const siteId = a.site.id;
    const faults = [];
    a.ctx.tryFeature = {
      admitAsk: async () => null,
      afterAsk: async () => { faults.push('called'); throw Object.assign(new Error('bookkeeping store down'), { code: 'ESTORE' }); },
    };
    // The model refuses: the visitor is told what the refusal says, whatever the bookkeeping does.
    const { LlmError, LLM_CODES } = await import('../../../packages/core/src/llm-error.js');
    a.ctx.services.llm = { ...a.ctx.services.llm, complete: async () => { throw new LlmError('provider down', { code: LLM_CODES.STATUS, status: 503 }); } };
    const r = await askAs(a, { question: 'When do you open?' }, {}, siteId);
    assert.notEqual(r.status, 500, 'a bookkeeping fault turned the refusal into a server fault');
    assert.ok(faults.length >= 1, 'the bookkeeping step ran at all');
  } finally { await a.close(); }
});

test('an unreadable history still keeps and acknowledges the file', async () => {
  const a = await answerApp();
  try {
    const real = a.ctx.store.listConversations.bind(a.ctx.store);
    let asked = 0;
    a.ctx.store.listConversations = async (id, o) => {
      if (o?.limit === 40) { asked += 1; throw Object.assign(new Error('history unreadable'), { code: 'ESTORE' }); }
      return real(id, o);
    };
    const m = multipart({ session_id: 'cake-1' }, [{ name: 'cake.jpg', bytes: PNG, type: 'image/jpeg' }]);
    const r = await a.inject({ method: 'POST', url: `/api/tenants/${a.site.id}/upload`, headers: m.headers, payload: m.payload });
    assert.equal(r.statusCode, 200, 'an unreadable history failed a kept upload');
    assert.equal(r.json().ok, true);
    assert.ok(asked >= 1, 'the history was read at all');
    a.ctx.store.listConversations = real;
    const turns = await a.store.listConversations(a.site.id);
    assert.equal(turns.length, 1, 'the file was not kept');
  } finally { await a.close(); }
});
