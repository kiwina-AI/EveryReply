// Curated answers with their files, documents and conversations.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { sitesApp, as, addSite, multipart, makePdf, PNG_1PX } from './helpers/sites-app.js';
import { t } from '../../core/src/strings.js';
import { newId } from '../../core/src/ids.js';

const req = (a, method, url, payload, who = 'full') => a.inject({ method, url, headers: as(a, who), payload });

test('curated answers take text only, bounded, with an http(s) link or none', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const u = `/api/tenants/${id}/overrides`;
    const r = await req(a, 'POST', u, { question: '  Do you deliver?  '.padEnd(400, 'x'), answer: 'Yes'.padEnd(2100, '.'), url: 'javascript:alert(1)' });
    assert.equal(r.statusCode, 200, r.body);
    const row = r.json();
    assert.equal(row.question.length, 300);
    assert.equal(row.answer.length, 2000);
    assert.equal(row.url, null);
    assert.equal(row.origin, 'manual');
    assert.equal(row.in_menu, true);
    for (const bad of [{ question: 5, answer: 'a' }, { question: 'q', answer: '   ' }, { question: '  ', answer: 'a' }, {}]) {
      assert.deepEqual((await req(a, 'POST', u, bad)).json(), { error: t('api.error.overrides.required') }, JSON.stringify(bad));
    }
    assert.equal((await req(a, 'POST', u, { question: 'q', answer: 'a', url: ' https://shop.example.com/x ' })).json().url, 'https://shop.example.com/x');
    assert.deepEqual((await req(a, 'POST', `/api/tenants/${newId()}/overrides`, { question: 'q', answer: 'a' })).json(), { error: t('api.error.generic.unknown-tenant') });
    const list = (await req(a, 'GET', u, undefined, 'read')).json().overrides;
    assert.equal(list.length, 2);
  } finally { await a.close(); }
});

test('editing needs a question or an answer and sets the origin to manual', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const o = (await req(a, 'POST', `/api/tenants/${id}/overrides`, { question: 'q', answer: 'a' })).json();
    const u = `/api/tenants/${id}/overrides/${o.id}`;
    assert.deepEqual((await req(a, 'PATCH', u, { question: 7 })).json(), { error: t('api.error.overrides.nothing-to-update') });
    assert.deepEqual((await req(a, 'PATCH', u, { answer: ' ' })).json(), { error: t('api.error.overrides.required') });
    assert.equal((await req(a, 'PATCH', u, { answer: 'new' })).json().answer, 'new');
    assert.deepEqual((await req(a, 'PATCH', `/api/tenants/${id}/overrides/${newId()}`, { answer: 'x' })).json(), { error: t('api.error.overrides.unknown-override') });
  } finally { await a.close(); }
});

test('concurrent menu toggles never exceed MENU_SIZE', async () => {
  const a = await sitesApp({ env: { MENU_SIZE: '2' } });
  try {
    const id = await addSite(a);
    const rows = [];
    for (let i = 0; i < 6; i++) rows.push((await req(a, 'POST', `/api/tenants/${id}/overrides`, { question: `q${i}`, answer: 'a' })).json());
    await Promise.all(rows.map((r) => req(a, 'PATCH', `/api/tenants/${id}/overrides/${r.id}/menu`, { in_menu: false })));
    const rs = await Promise.all(rows.map((r) => req(a, 'PATCH', `/api/tenants/${id}/overrides/${r.id}/menu`, { in_menu: true })));
    assert.equal(rs.filter((r) => r.statusCode === 200).length, 2);
    const full = rs.find((r) => r.statusCode === 409).json();
    assert.deepEqual(full, { error: t('api.error.overrides.menu-full', { size: 2 }), code: 'menu_full', menu_size: 2 });
    assert.equal((await a.store.listOverrides(id)).filter((o) => o.in_menu).length, 2);
    assert.deepEqual((await req(a, 'PATCH', `/api/tenants/${id}/overrides/${newId()}/menu`, { in_menu: true })).json(), { error: t('api.error.overrides.unknown-answer') });
  } finally { await a.close(); }
});

test('an answer file is replaced, removed and deleted with no orphan and no 500', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const o = (await req(a, 'POST', `/api/tenants/${id}/overrides`, { question: 'menu', answer: 'see file' })).json();
    const u = `/api/tenants/${id}/overrides/${o.id}/attachment`;
    const up = (file) => { const m = multipart({}, file); return a.inject({ method: 'POST', url: u, headers: { ...as(a, 'full'), ...m.headers }, payload: m.payload }); };
    const first = await up({ name: '../menu.png', bytes: PNG_1PX, type: 'text/plain' });
    assert.equal(first.statusCode, 200, first.body);
    assert.deepEqual({ ...first.json().attachment, id: 'x' }, { id: 'x', name: '_menu.png', mime: 'image/png', inline: true, size: PNG_1PX.length });
    const second = (await up({ name: 'price list.pdf', bytes: Buffer.from('%PDF-1.4 tiny') })).json().attachment;
    assert.deepEqual(await a.files(), [second.id], 'the old file goes once the row points away');
    const got = await a.inject({ method: 'GET', url: `/api/tenants/${id}/answer-files/${o.id}` });
    assert.equal(got.statusCode, 200);
    assert.equal(got.headers['content-type'], 'application/octet-stream');
    assert.equal(got.headers['cache-control'], 'private, max-age=300');
    assert.equal(got.headers['content-disposition'], `attachment; filename="price list.pdf"; filename*=UTF-8''price%20list.pdf`);
    const svg = await up({ name: 'x.svg', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>\u0001') });
    assert.equal(svg.statusCode, 415);
    assert.deepEqual(svg.json(), { error: t('api.error.overrides.attachment-unsupported'), code: 'unsupported_type' });
    assert.deepEqual((await req(a, 'DELETE', u)).json(), { deleted: true });
    assert.deepEqual(await a.files(), []);
    assert.deepEqual((await req(a, 'DELETE', u)).json(), { deleted: true });
    const third = (await up({ name: 'n.txt', bytes: Buffer.from('plain text') })).json().attachment;
    assert.ok(third.id);
    assert.deepEqual((await req(a, 'DELETE', `/api/tenants/${id}/overrides/${o.id}`)).json(), { deleted: true });
    assert.deepEqual(await a.files(), []);
    assert.deepEqual((await req(a, 'DELETE', `/api/tenants/${id}/overrides/${o.id}`)).json(), { error: t('api.error.overrides.unknown-override') });
    assert.deepEqual((await req(a, 'DELETE', `/api/tenants/${newId()}/overrides/${o.id}`)).json(), { error: t('api.error.overrides.unknown-override') });
  } finally { await a.close(); }
});

test('answer files: 503 while off, 404 without a file, 410 when the bytes are gone', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const o = (await req(a, 'POST', `/api/tenants/${id}/overrides`, { question: 'q', answer: 'a' })).json();
    const g = () => a.inject({ method: 'GET', url: `/api/tenants/${id}/answer-files/${o.id}` });
    assert.deepEqual((await g()).json(), { error: t('api.error.answer-files.none') });
    const m = multipart({}, { name: 'a.txt', bytes: Buffer.from('hello') });
    const att = (await a.inject({ method: 'POST', url: `/api/tenants/${id}/overrides/${o.id}/attachment`, headers: { ...as(a, 'full'), ...m.headers }, payload: m.payload })).json().attachment;
    await req(a, 'POST', `/api/tenants/${id}/enabled`, { enabled: false });
    assert.equal((await g()).statusCode, 503);
    await req(a, 'POST', `/api/tenants/${id}/enabled`, { enabled: true });
    const { unlink } = await import('node:fs/promises');
    await unlink(join(a.uploads, att.id));
    const gone = await g();
    assert.equal(gone.statusCode, 410);
    assert.deepEqual(gone.json(), { error: t('api.error.attachments.gone') });
    assert.deepEqual((await a.inject({ method: 'GET', url: `/api/tenants/${newId()}/answer-files/${o.id}` })).json(), { error: t('api.error.generic.unknown-tenant') });
  } finally { await a.close(); }
});

test('multipart refusals on an answer file: no file, two files, too many fields, too large', async () => {
  const a = await sitesApp({ env: { MAX_UPLOAD_BYTES: '2048' } });
  try {
    const id = await addSite(a);
    const o = (await req(a, 'POST', `/api/tenants/${id}/overrides`, { question: 'q', answer: 'a' })).json();
    const send = (m) => a.inject({ method: 'POST', url: `/api/tenants/${id}/overrides/${o.id}/attachment`, headers: { ...as(a, 'full'), ...m.headers }, payload: m.payload });
    assert.deepEqual((await send(multipart({ a: '1' }))).json(), { error: t('api.error.upload.no-file'), code: 'no_file' });
    const two = multipart({}, { name: 'a.txt', bytes: Buffer.from('a') }, [{ name: 'b.txt', bytes: Buffer.from('b') }]);
    assert.deepEqual((await send(two)).json(), { error: t('api.error.upload.one-file'), code: 'too_many_files' });
    const fields = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`f${i}`, 'v']));
    assert.deepEqual((await send(multipart(fields, { name: 'a.txt', bytes: Buffer.from('a') }))).json(), { error: t('api.error.upload.invalid-format'), code: 'invalid_format' });
    const big = await send(multipart({}, { name: 'a.txt', bytes: Buffer.alloc(3000, 0x61) }));
    assert.equal(big.statusCode, 413);
    assert.deepEqual(big.json(), { error: t('api.error.upload.too-large', { mb: 0.0019 }), code: 'too_large' });
    assert.deepEqual(await a.files(), []);
  } finally { await a.close(); }
});

test('documents are extracted (PDF in a worker, UTF-16 text), listed, previewed by sniffed type and deleted', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const up = (file) => { const m = multipart({}, file); return a.inject({ method: 'POST', url: `/api/tenants/${id}/docs`, headers: { ...as(a, 'full'), ...m.headers }, payload: m.payload }); };
    const pdf = await up({ name: 'price-list.pdf', type: 'application/pdf', bytes: makePdf(['Price list of the bakery at www.bakery.example', 'Sourdough loaf four dollars and fifty cents']) });
    assert.equal(pdf.statusCode, 200, pdf.body);
    const d = pdf.json();
    assert.deepEqual(Object.keys(d).sort(), ['bytes', 'chunk_count', 'created_at', 'id', 'mimetype', 'name']);
    assert.equal(d.chunk_count, 1);
    const text = (await req(a, 'GET', `/api/tenants/${id}/docs/${d.id}/text`, undefined, 'read')).json();
    assert.match(text.text, /Sourdough loaf/);
    const u16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Opening hours of the bakery are nine to five every weekday.', 'utf16le')]);
    const txt = await up({ name: 'hours.txt', type: 'text/plain', bytes: u16 });
    assert.equal(txt.statusCode, 200, txt.body);
    const html = await up({ name: 'evil.txt', type: 'text/plain', bytes: Buffer.from('<html><script>alert(1)</script> enough words here to be one chunk of text</html>') });
    const f = await a.inject({ method: 'GET', url: `/api/tenants/${id}/docs/${html.json().id}/file`, headers: as(a, 'read') });
    assert.equal(f.headers['content-type'], 'text/plain; charset=utf-8');
    assert.equal(f.headers['content-security-policy'], "sandbox; default-src 'none'");
    assert.match(f.headers['content-disposition'], /^inline;/);
    const dl = await a.inject({ method: 'GET', url: `/api/tenants/${id}/docs/${d.id}/file?download=1`, headers: as(a, 'read') });
    assert.match(dl.headers['content-disposition'], /^attachment;/);
    const list = (await req(a, 'GET', `/api/tenants/${id}/docs`, undefined, 'read')).json().docs;
    assert.equal(list.length, 3);
    assert.ok(list.every((x) => x.has_original === true && !('chunks' in x)));
    assert.deepEqual((await req(a, 'DELETE', `/api/tenants/${id}/docs/${d.id}`)).json(), { deleted: true });
    assert.deepEqual((await req(a, 'DELETE', `/api/tenants/${id}/docs/${d.id}`)).json(), { error: t('api.error.docs.unknown') });
    assert.deepEqual((await req(a, 'GET', `/api/tenants/${newId()}/docs`, undefined, 'read')).json(), { docs: [] });
  } finally { await a.close(); }
});

test('documents: binary, empty, unreadable PDF and oversized uploads are refused with the specified words', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const up = (file) => { const m = multipart({}, file); return a.inject({ method: 'POST', url: `/api/tenants/${id}/docs`, headers: { ...as(a, 'full'), ...m.headers }, payload: m.payload }); };
    assert.deepEqual((await up({ name: 'a.bin', bytes: Buffer.from([1, 0, 2, 3]) })).json(), { error: t('api.error.docs.binary') });
    assert.deepEqual((await up({ name: 'a.txt', bytes: Buffer.from('too short') })).json(), { error: t('api.error.docs.no-text') });
    const bad = await up({ name: 'broken.pdf', bytes: Buffer.from('%PDF-garbage') });
    assert.equal(bad.statusCode, 400);
    assert.equal(typeof bad.json().error, 'string');
    const big = await up({ name: 'big.txt', bytes: Buffer.alloc(10 * 1024 * 1024 + 1, 0x61) });
    assert.equal(big.statusCode, 413);
    assert.deepEqual(big.json(), { error: t('api.error.docs.too-large', { mb: 10 }) });
    assert.equal((await a.store.listDocuments(id)).length, 0);
  } finally { await a.close(); }
});

test('conversations group by session, oldest message first, unanswered by one rule', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    await a.store.addConversation(id, { question: 'Do you deliver?', answer: 'Yes.', sources: [], trace: { found: true }, session_id: 's-1' });
    await a.store.addConversation(id, { question: 'Do you open on Sunday?', answer: 'Not found.', sources: [], trace: { found: false }, session_id: 's-1' });
    await a.store.addConversation(id, { question: 'Old question', answer: 'x', sources: [] });
    await a.store.addConversation(id, { question: 'Prices?', answer: 'From the curated list', override_hit: true });
    const b = (await req(a, 'GET', `/api/tenants/${id}/conversations`, undefined, 'read')).json();
    assert.equal(b.total_turns, 4);
    const s1 = b.sessions.find((s) => s.id === 's-1');
    assert.equal(s1.turns, 2);
    assert.equal(s1.opener, 'Do you deliver?');
    assert.deepEqual(s1.messages.map((m) => m.unanswered), [false, true]);
    assert.equal(b.sessions.filter((s) => s.id.startsWith('solo:')).length, 2);
    assert.equal(b.sessions.find((s) => s.opener === 'Old question').unanswered, 1, 'legacy rule: no source and not curated');
    assert.equal(b.sessions.find((s) => s.opener === 'Prices?').curated, 1);
    await req(a, 'POST', `/api/tenants/${id}/overrides`, { question: 'Do you open on Sunday?', answer: 'Yes' });
    const after = (await req(a, 'GET', `/api/tenants/${id}/conversations`, undefined, 'read')).json();
    assert.deepEqual(after.sessions.find((s) => s.id === 's-1').messages.map((m) => m.unanswered), [false, false], 'a curated answer clears the tag');
    assert.deepEqual((await req(a, 'GET', `/api/tenants/${newId()}/conversations`, undefined, 'read')).json(), { sessions: [], total_turns: 0 });
  } finally { await a.close(); }
});

test('every conversation the console lists can be deleted by its id, whatever the session id holds', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const sessions = [' padded ', 'x'.repeat(64), 'tab\there', '%'.repeat(64), '\u05e9'.repeat(64), '\u20ac'.repeat(64), '\u{1F600}'.repeat(32)];
    for (const s of sessions) await a.store.addConversation(id, { question: 'q', answer: 'a', session_id: s });
    const listed = (await req(a, 'GET', `/api/tenants/${id}/conversations`, undefined, 'read')).json().sessions.map((x) => x.id);
    assert.equal(listed.length, sessions.length);
    for (const cid of listed) {
      assert.deepEqual((await req(a, 'DELETE', `/api/tenants/${id}/conversations/${encodeURIComponent(cid)}`)).json(), { removed: 1 }, JSON.stringify(cid));
    }
    assert.deepEqual((await req(a, 'DELETE', `/api/tenants/${id}/conversations/${'y'.repeat(65)}`)).json(), { error: t('api.error.conversations.not-found') });
  } finally { await a.close(); }
});

test('deleting a conversation removes its turns and their files; nothing matched is 404', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    await mkdir(a.uploads, { recursive: true });
    const fid = newId();
    await writeFile(join(a.uploads, fid), 'x');
    await a.store.addConversation(id, { question: 'a', answer: 'b', session_id: 's 2/x', attachment: { id: fid, name: 'p.txt', mime: 'text/plain', inline: false, size: 1 } });
    const solo = (await a.store.addConversation(id, { question: 'c', answer: 'd' })).row;
    const att = await a.inject({ method: 'GET', url: `/api/tenants/${id}/attachments/${(await a.store.listConversations(id)).find((x) => x.attachment).id}`, headers: as(a, 'read') });
    assert.equal(att.statusCode, 200);
    assert.equal(att.headers['cache-control'], 'private, no-store');
    assert.deepEqual((await req(a, 'DELETE', `/api/tenants/${id}/conversations/${encodeURIComponent('s 2/x')}`)).json(), { removed: 1 });
    assert.deepEqual(await a.files(), []);
    assert.deepEqual((await req(a, 'DELETE', `/api/tenants/${id}/conversations/solo:${solo.id}`)).json(), { removed: 1 });
    assert.deepEqual((await req(a, 'DELETE', `/api/tenants/${id}/conversations/solo:${solo.id}`)).json(), { error: t('api.error.conversations.not-found') });
    assert.deepEqual((await req(a, 'DELETE', `/api/tenants/${newId()}/conversations/x`)).json(), { error: t('api.error.generic.unknown-tenant') });
  } finally { await a.close(); }
});

test('turns of one conversation written in the same millisecond keep the order they were written in', async () => {
  const { groupConversations } = await import('../src/sites/conversations.js');
  const when = '2026-12-03T10:00:00.000Z';
  // newest first, as the store lists them
  const turns = [3, 2, 1].map((n) => ({ id: `t${n}`, question: `q${n}`, answer: 'a', sources: [], trace: {}, session_id: 's', created_at: when }));
  const [g] = groupConversations(turns, () => false);
  assert.deepEqual(g.messages.map((m) => m.question), ['q1', 'q2', 'q3']);
  assert.equal(g.opener, 'q1');
});
