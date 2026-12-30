// Per-site settings: retention, switch, hours, greeting, name, title,
// appearance and the bubble picture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { sitesApp, as, addSite, PNG_1PX } from './helpers/sites-app.js';
import { t } from '../../core/src/strings.js';
import { newId } from '../../core/src/ids.js';
import { appearanceOptions, GLYPHS, contrast, onAccent, accentText } from '../src/sites/appearance.js';

const post = (a, id, path, payload, who = 'full') => a.inject({ method: 'POST', url: `/api/tenants/${id}/${path}`, headers: as(a, who), payload });

test('retention takes 0-3650, digits, null or "forever"; blank and fractions are refused before the site', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    for (const [v, want] of [[0, 0], ['30', 30], [null, null], ['forever', null], [3650, 3650]]) {
      const r = await post(a, id, 'retention', { retention_days: v });
      assert.deepEqual(r.json(), { retention_days: want, purged: 0 }, String(v));
    }
    for (const v of ['', ' ', '7.5', 7.5, -1, 3651, ' 30', true, {}, []]) {
      const r = await post(a, newId(), 'retention', { retention_days: v });
      assert.equal(r.statusCode, 400, JSON.stringify(v));
      assert.deepEqual(r.json(), { error: t('api.error.retention.invalid') });
    }
    assert.equal((await post(a, id, 'retention', {})).statusCode, 400);
    assert.deepEqual((await post(a, newId(), 'retention', { retention_days: 7 })).json(), { error: t('api.error.generic.unknown-tenant') });
  } finally { await a.close(); }
});

test('a retention change purges old turns at once and unlinks their files', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    await mkdir(a.uploads, { recursive: true });
    const fid = newId();
    await writeFile(join(a.uploads, fid), 'old file');
    await a.store.setRetention(id, null);
    await a.store.addConversation(id, { question: 'q', answer: 'a', attachment: { id: fid, name: 'a.txt', mime: 'text/plain', inline: false, size: 8 } });
    await a.store.addConversation(id, { question: 'q2', answer: 'a2' });
    await new Promise((r) => setTimeout(r, 5));
    const r = await post(a, id, 'retention', { retention_days: 0 });
    assert.deepEqual(r.json(), { retention_days: 0, purged: 2 });
    assert.deepEqual(await a.files(), []);
  } finally { await a.close(); }
});

test('the switch takes only true or false', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    assert.deepEqual((await post(a, id, 'enabled', { enabled: false })).json(), { enabled: false });
    assert.equal((await a.store.getTenant(id)).enabled, false);
    for (const v of ['false', 0, null, undefined]) assert.deepEqual((await post(a, id, 'enabled', { enabled: v })).json(), { error: t('api.error.enabled.invalid') });
  } finally { await a.close(); }
});

test('hours: null clears; a schedule is normalised; offsets and unknown zones are refused', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const hours = { mode: 'schedule', tz: '', windows: [{ day: 1, start: ' 9:00', end: '17:00' }], capture: 'yes', message: '  Closed  ' };
    const r = (await post(a, id, 'hours', { hours })).json();
    assert.deepEqual(r.hours, { mode: 'schedule', tz: 'Asia/Jerusalem', windows: [{ day: 1, start: '9:00', end: '17:00' }], capture: false, message: 'Closed' });
    assert.equal(typeof r.open_now, 'boolean');
    assert.deepEqual((await post(a, id, 'hours', { hours: null })).json(), { hours: null, open_now: true });
    assert.deepEqual((await post(a, id, 'hours', {})).json(), { error: t('api.error.hours.invalid') });
    assert.deepEqual((await post(a, id, 'hours', { hours: { tz: '+02:00' } })).json(), { error: t('api.error.hours.tz-offset', { tz: '+02:00' }) });
    assert.deepEqual((await post(a, id, 'hours', { hours: { tz: 'Mars/Base' } })).json(), { error: t('api.error.hours.tz-unknown', { tz: 'Mars/Base' }) });
    const many = Array.from({ length: 337 }, () => ({ day: 0, start: '09:00', end: '10:00' }));
    assert.deepEqual((await post(a, id, 'hours', { hours: { windows: many } })).json(), { error: t('api.error.hours.invalid') });
  } finally { await a.close(); }
});

test('greeting, name and title are trimmed and cut; a blank name restores the host name', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    assert.deepEqual((await post(a, id, 'greeting', { greeting: '  ' + 'g'.repeat(250) })).json(), { greeting: 'g'.repeat(200) });
    assert.deepEqual((await post(a, id, 'greeting', {})).json(), { greeting: '' });
    assert.deepEqual((await post(a, id, 'name', { name: ' Example Shop ' })).json(), { name: 'Example Shop', is_default: false });
    assert.deepEqual((await post(a, id, 'name', { name: ' ' })).json(), { name: 'shop.example.com', is_default: true });
    assert.deepEqual((await post(a, id, 'title', { bot_title: 'T'.repeat(70) })).json(), { bot_title: 'T'.repeat(60) });
    assert.deepEqual((await post(a, newId(), 'name', { name: 'x' })).json(), { error: t('api.error.generic.no-such-site') });
  } finally { await a.close(); }
});

test('appearance: colour, contrast and position are checked; an unknown glyph is chat', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const ok = (await post(a, id, 'appearance', { accent: '0066D6', position: 'RIGHT', icon: '<svg onload=x>' })).json();
    assert.deepEqual(ok, { accent: '#0066d6', position: 'right', icon: 'chat', on_accent: '#ffffff' });
    const site = await a.store.getTenant(id);
    assert.deepEqual([site.accent_color, site.widget_position, site.bubble_icon], ['#0066d6', 'right', 'chat']);
    assert.deepEqual((await post(a, id, 'appearance', { accent: '#06d', position: 'left' })).json(), { error: t('api.error.appearance.invalid-colour') });
    assert.deepEqual((await post(a, id, 'appearance', { accent: '#777777', position: 'left' })).json(), { error: t('api.error.appearance.too-light') });
    assert.deepEqual((await post(a, id, 'appearance', { accent: '#0066d6', position: 'top' })).json(), { error: t('api.error.appearance.invalid-position') });
  } finally { await a.close(); }
});

test('every offered swatch passes the check, the default included; accent text stays readable', async () => {
  const o = appearanceOptions();
  assert.ok(o.accents.includes(o.default_accent));
  for (const c of o.accents) assert.ok(onAccent(c), c);
  for (const c of o.accents) assert.ok(contrast(accentText(c).toLowerCase(), '#f3f5ec') >= 4.5, c);
  assert.deepEqual(Object.keys(o.icons).sort(), [...GLYPHS].sort());
  for (const m of Object.values(o.icons)) assert.ok(m.length > 10 && !m.includes('<svg'));
  const a = await sitesApp();
  try {
    assert.deepEqual((await a.inject({ method: 'GET', url: '/api/appearance-options', headers: as(a, 'read') })).json(), o);
  } finally { await a.close(); }
});

test('the bubble picture is a PNG up to 64 KiB, served publicly, refused while off', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const png = 'data:image/png;base64,' + PNG_1PX.toString('base64');
    assert.deepEqual((await post(a, id, 'bubble-image', { image: png })).json(), { ok: true, image: true });
    const g = await a.inject({ method: 'GET', url: `/api/tenants/${id}/bubble.png` });
    assert.equal(g.statusCode, 200);
    assert.equal(g.headers['content-type'], 'image/png');
    assert.equal(g.headers['content-security-policy'], "default-src 'none'; sandbox");
    assert.equal(g.headers['cache-control'], 'public, max-age=300');
    assert.deepEqual(g.rawPayload, PNG_1PX);
    const list = (await a.inject({ method: 'GET', url: '/api/tenants', headers: as(a, 'session') })).json().tenants;
    assert.equal(list[0].bubble_image, true);
    assert.deepEqual((await post(a, id, 'bubble-image', { image: 'not base64!' })).json(), { error: t('api.error.bubble-image.not-image') });
    assert.deepEqual((await post(a, id, 'bubble-image', { image: Buffer.alloc(70000, 1).toString('base64') })).json(), { error: t('api.error.bubble-image.too-big') });
    assert.deepEqual((await post(a, id, 'bubble-image', { image: Buffer.from('GIF89a......').toString('base64') })).json(), { error: t('api.error.bubble-image.wrong-type') });
    await post(a, id, 'enabled', { enabled: false });
    const off = await a.inject({ method: 'GET', url: `/api/tenants/${id}/bubble.png` });
    assert.equal(off.statusCode, 503);
    assert.deepEqual(off.json(), { error: t('api.error.upload.switched-off'), code: 'disabled' });
    await post(a, id, 'enabled', { enabled: true });
    assert.deepEqual((await post(a, id, 'bubble-image', { image: null })).json(), { ok: true, image: false });
    const none = await a.inject({ method: 'GET', url: `/api/tenants/${id}/bubble.png` });
    assert.equal(none.statusCode, 404);
    assert.deepEqual(none.json(), { error: t('api.error.bubble-image.none') });
  } finally { await a.close(); }
});

test('ignore rules of any other shape than text or a list are refused and the stored rules are kept', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    assert.equal((await post(a, id, 'excludes', { excludes: ['/admin'] })).statusCode, 200);
    for (const bad of [5, true, { a: 1 }, null]) {
      assert.equal((await post(a, id, 'excludes', { excludes: bad })).statusCode, 400, JSON.stringify(bad));
    }
    assert.deepEqual((await a.store.getTenant(id)).excludes, ['/admin']);
  } finally { await a.close(); }
});
