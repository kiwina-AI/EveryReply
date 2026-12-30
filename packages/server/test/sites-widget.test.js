// GET /widget.js and GET /widget/frame on the Node host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sitesApp, as, addSite } from './helpers/sites-app.js';
import { t } from '../../core/src/strings.js';
import { newId } from '../../core/src/ids.js';
import { GLYPH_MARKUP } from '../src/sites/appearance.js';

const cfgOf = (body) => JSON.parse(body.slice(body.indexOf('=') + 1, body.indexOf(';\n')).replace(/\\u003c/g, '<').replace(/\\u003e/g, '>').replace(/\\u0026/g, '&'));

test('an unknown, malformed or missing site gets a single newline, always 200 and no-store', async () => {
  const a = await sitesApp();
  try {
    for (const q of ['', '?tenant=', `?tenant=${newId()}`, '?tenant=../../x', '?tenant=constructor', '?tenant=__proto__']) {
      const r = await a.inject({ method: 'GET', url: '/widget.js' + q, headers: as(a, 'full') });
      assert.equal(r.statusCode, 200, q);
      assert.equal(r.body, '\n', q);
      assert.equal(r.headers['content-type'], 'application/javascript; charset=utf-8');
      assert.equal(r.headers['cache-control'], 'no-store');
      assert.equal(r.headers['x-content-type-options'], 'nosniff');
    }
  } finally { await a.close(); }
});

test('the configuration is escaped and carries the site settings; switched off is a comment', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/name`, headers: as(a, 'full'), payload: { name: 'Shop </script><script>alert(1)</script>' } });
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/appearance`, headers: as(a, 'full'), payload: { accent: '#0066d6', position: 'left', icon: 'cart' } });
    for (const q of ['Hours?', 'hours?', 'Delivery?']) await a.inject({ method: 'POST', url: `/api/tenants/${id}/overrides`, headers: as(a, 'full'), payload: { question: q, answer: 'x' } });
    const r = await a.inject({ method: 'GET', url: `/widget.js?tenant=${id.toUpperCase()}&pa=forged` });
    assert.equal(r.body.includes('</script>'), false, 'no closing script tag anywhere');
    assert.ok(r.body.startsWith('window.__EVERYREPLY_CFG__='));
    const c = cfgOf(r.body);
    assert.equal(c.tenant, id);
    assert.equal(c.api, '');
    assert.equal(c.name, 'Shop </script><script>alert(1)</script>');
    assert.deepEqual([c.accent, c.onaccent, c.position], ['#0066d6', '#ffffff', 'left']);
    assert.equal(c.icon, GLYPH_MARKUP.cart);
    assert.deepEqual(c.menu, ['Hours?', 'Delivery?'], 'de-duplicated, in list order');
    assert.equal(c.preview_ask, '', 'a ticket that does not verify is not echoed');
    assert.equal(c.turnstile_sitekey, '');
    assert.equal(c.closed, false);
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/enabled`, headers: as(a, 'full'), payload: { enabled: false } });
    const off = await a.inject({ method: 'GET', url: `/widget.js?tenant=${id}` });
    assert.equal(off.body, t('widget.script.turned-off') + '\n');
  } finally { await a.close(); }
});

test('closed hours keep the widget with the closed message; a valid preview ticket is echoed', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/hours`, headers: as(a, 'full'), payload: { hours: { mode: 'schedule', tz: 'UTC', windows: [] } } });
    a.ctx.previewTickets = { verifyAsk: async (sid, pa) => sid === id && pa === 'good.ticket' };
    const c = cfgOf((await a.inject({ method: 'GET', url: `/widget.js?tenant=${id}&pa=good.ticket` })).body);
    assert.equal(c.closed, true);
    assert.equal(c.closed_message, t('answer.en.closed.default'));
    assert.equal(c.preview_ask, 'good.ticket');
  } finally { await a.close(); }
});

test('a demonstration site is unknown without the Try feature, and with it needs its key', async () => {
  const a = await sitesApp();
  try {
    const made = await a.store.createTenant({ name: 'demo.example.com', site_url: 'https://demo.example.com/', expires_at: new Date(Date.now() + 3600000) });
    const id = made.row.id;
    assert.equal((await a.inject({ method: 'GET', url: `/widget.js?tenant=${id}&key=k` })).body, '\n');
    a.ctx.tryFeature = { verifyKey: async (sid, key) => sid === id && key === 'k' };
    assert.equal((await a.inject({ method: 'GET', url: `/widget.js?tenant=${id}&key=bad` })).body, t('widget.script.unknown-demonstration') + '\n');
    const c = cfgOf((await a.inject({ method: 'GET', url: `/widget.js?tenant=${id}&key=k` })).body);
    assert.equal(c.try_key, 'k');
    assert.equal(c.notice, t('try.widget.notice', { name: 'demo.example.com' }));
    assert.equal(c.turnstile_sitekey, '');
  } finally { await a.close(); }
});

test('the frame is framable by any page and hides the referrer', async () => {
  const a = await sitesApp();
  try {
    const r = await a.inject({ method: 'GET', url: `/widget/frame?tenant=${newId()}&key=${'k'.repeat(300)}&preview=1&pa=a.b` });
    assert.equal(r.statusCode, 200);
    assert.equal(r.headers['x-frame-options'], undefined);
    assert.equal(r.headers['content-security-policy'], undefined);
    assert.equal(r.headers['referrer-policy'], 'no-referrer');
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.match(r.body, /viewport-fit=cover/);
    assert.ok(r.body.includes(`key&#61;${'k'.repeat(200)}&amp;preview&#61;1&amp;pa&#61;a.b"`), 'key cut to 200, preview as a flag');
    const bad = await a.inject({ method: 'GET', url: '/widget/frame?tenant=<x>' });
    assert.equal(bad.body, `<!doctype html><title>${t('widget.frame.document-title')}</title>`);
  } finally { await a.close(); }
});
