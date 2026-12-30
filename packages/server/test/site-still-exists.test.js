// A visitor's request is answered only for a site that still exists when the
// answer is given: the bakery's site removed while an upload is in flight ends
// in the unknown-site refusal, never in an acknowledgement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { t } from '../../../packages/core/src/strings.js';
import { answerApp, multipart } from '../../../packages/server/test/helpers/answer-app.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);

test('a site removed while an upload is in flight is unknown', async () => {
  const a = await answerApp();
  try {
    const me = (await a.store.listAdmins())[0];
    const ticket = await a.ctx.previewTickets.mintAsk(a.site.id, { id: me.id, epoch: me.session_epoch });
    // The slow work of the request: the site is removed while the ticket is being checked.
    const real = a.ctx.previewTickets.verifyAsk.bind(a.ctx.previewTickets);
    a.ctx.previewTickets.verifyAsk = async (siteId, value) => {
      const held = await real(siteId, value);
      await a.store.deleteTenant(a.site.id);
      return held;
    };
    const m = multipart({ preview_ask: ticket }, [{ name: 'cake.jpg', bytes: PNG, type: 'image/jpeg' }]);
    const r = await a.inject({ method: 'POST', url: `/api/tenants/${a.site.id}/upload`, headers: m.headers, payload: m.payload });
    assert.equal(r.statusCode, 404, 'an upload to a removed site was acknowledged');
    assert.deepEqual(r.json(), { error: t('api.error.generic.unknown-tenant') });
  } finally { await a.close(); }
});

test('an upload to the site as it stands is still acknowledged', async () => {
  const a = await answerApp();
  try {
    const me = (await a.store.listAdmins())[0];
    const ticket = await a.ctx.previewTickets.mintAsk(a.site.id, { id: me.id, epoch: me.session_epoch });
    const m = multipart({ preview_ask: ticket }, [{ name: 'cake.jpg', bytes: PNG, type: 'image/jpeg' }]);
    const r = await a.inject({ method: 'POST', url: `/api/tenants/${a.site.id}/upload`, headers: m.headers, payload: m.payload });
    assert.equal(r.statusCode, 200, 'an upload on the preview path is acknowledged');
    assert.equal(r.json().ok, true);
  } finally { await a.close(); }
});

test('every preview path reads the site again before it answers', () => {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  walk(join(ROOT, 'packages', 'server', 'src', 'routes'));
  // A route whose answer stands on a preview ticket: the ticket is checked, then the answer is given.
  const subjects = out.filter((m) => /previewOf\(/.test(m.text));
  assert.ok(subjects.length >= 1, `${subjects.length} routes answer on a preview ticket`);
  const bad = subjects.filter((m) => !/siteForVisitor\(/.test(m.text))
    .map((m) => `${m.path}: a preview answer is given without reading the site again`);
  assert.deepEqual(bad, [], 'a preview answer stands on a site read before the request did its work');
});

test('a route that reads its site again answers from the record it read again, never the earlier one', async () => {
  const { readFileSync: read, readdirSync: list } = await import('node:fs');
  const dir = new URL('../src/routes/', import.meta.url);
  let reached = 0;
  for (const f of list(dir).filter((n) => n.endsWith('.js'))) {
    const text = read(new URL(f, dir), 'utf8');
    for (const m of text.matchAll(/const (\w+) = await siteRefusal\([^)]*\);([\s\S]*?)\n\s*\}\n/g)) {
      reached++;
      const after = m[2];
      assert.ok(!/(?<![\w.])site\.\w+/.test(after), `${f}: the code after reading the site again as ${m[1]} still reads the earlier record`);
    }
  }
  assert.ok(reached > 0, 'no route reads its site again');
});
