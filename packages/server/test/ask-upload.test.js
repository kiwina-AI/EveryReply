// POST /api/tenants/:id/upload: refusals in order, the stored file and turn, the
// acknowledgement's language, the upload cap and the visitor check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stat, readdir } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { join } from 'node:path';
import { t } from '../../core/src/strings.js';
import { answerApp, askAs, multipart } from './helpers/answer-app.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
const send = async (a, fields, files, siteId = a.site.id) => {
  const m = multipart(fields, files);
  const r = await a.inject({ method: 'POST', url: `/api/tenants/${siteId}/upload`, headers: m.headers, payload: m.payload });
  return { status: r.statusCode, body: r.json() };
};
const png = (name = 'leak.jpg') => [{ name, bytes: PNG, type: 'image/jpeg' }];

test('a kept file is stored 0600 in a 0700 folder and recorded with its session', async () => {
  const a = await answerApp();
  try {
    const r = await send(a, { session_id: 'sess-1' }, png());
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, answer: t('answer.en.attachment-received'), attachment: { name: 'leak.png', size: PNG.length } });
    const dir = join(a.dir, 'uploads');
    const [file] = await readdir(dir);
    assert.equal((await stat(dir)).mode & 0o777, 0o700);
    assert.equal((await stat(join(dir, file))).mode & 0o777, 0o600);
    const [turn] = await a.store.listConversations(a.site.id);
    assert.equal(turn.question, '[leak.png]');
    assert.equal(turn.session_id, 'sess-1');
    assert.deepEqual(turn.attachment, { id: file, name: 'leak.png', mime: 'image/png', inline: true, size: PNG.length });
    assert.equal(turn.trace.provider, null);
  } finally { await a.close(); }
});

test('the acknowledgement follows the caption, else this session\'s questions', async () => {
  const a = await answerApp();
  try {
    assert.equal((await send(a, { caption: 'הקבלה שלי' }, png())).body.answer, t('answer.he.attachment-received'));
    await askAs(a, { question: 'יש לכם משלוחים?', session_id: 'he-1' });
    await a.ctx.answers.settled();
    assert.equal((await send(a, { session_id: 'he-1' }, png())).body.answer, t('answer.he.attachment-received'));
    assert.equal((await send(a, { session_id: 'other' }, png())).body.answer, t('answer.en.attachment-received'));
  } finally { await a.close(); }
});

test('multipart refusals', async () => {
  const a = await answerApp({ env: { MAX_UPLOAD_BYTES: String(2 * 1048576) } });
  try {
    assert.deepEqual((await send(a, { caption: 'x' }, [])).body, { error: t('api.error.upload.no-file'), code: 'no_file' });
    assert.equal((await send(a, {}, [...png(), ...png()])).body.code, 'too_many_files');
    const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`f${i}`, 'v']));
    assert.equal((await send(a, many, png())).body.code, 'invalid_format');
    const big = await send(a, {}, [{ name: 'big.txt', bytes: Buffer.alloc(2 * 1048576 + 1, 0x61) }]);
    assert.equal(big.status, 413);
    assert.deepEqual(big.body, { error: t('api.error.upload.too-large', { mb: 2 }), code: 'too_large' });
    const bin = await send(a, {}, [{ name: 'x.png', bytes: Buffer.from([0, 1, 2, 3, 4]) }]);
    assert.equal(bin.status, 415);
    assert.equal(bin.body.code, 'unsupported_type');
    assert.equal((await a.store.listConversations(a.site.id)).length, 0);
  } finally { await a.close(); }
});

test('switched off, closed and demonstrations are refused before the body is read', async () => {
  const a = await answerApp({ site: { expires_at: new Date(Date.now() + 3600_000).toISOString() } });
  try {
    a.ctx.tryFeature = { admitAsk: async () => null };
    assert.deepEqual((await send(a, {}, png())).body, { error: t('api.error.upload.not-available-in-demo'), code: 'not_available' });
    await a.store.updateTenant(a.site.id, { expires_at: null, enabled: false });
    assert.deepEqual((await send(a, {}, png())).body, { error: t('api.error.upload.switched-off'), code: 'disabled' });
    await a.store.updateTenant(a.site.id, { enabled: true, hours: { mode: 'schedule', tz: 'UTC', windows: [], capture: true, message: '' } });
    const c = await send(a, {}, png());
    assert.equal(c.status, 503);
    assert.equal(c.body.code, 'closed');
    assert.equal(c.body.error, t('answer.en.closed.default'), 'an upload refused while closed is not told it was saved');
  } finally { await a.close(); }
});

test('uploads count on their own cap; a preview keeps and counts nothing', async () => {
  const a = await answerApp();
  try {
    await a.store.patchSettings({ visitor_questions_per_day: 1 });
    assert.equal((await send(a, {}, png())).status, 200);
    const over = await send(a, {}, png());
    assert.equal(over.status, 429);
    assert.deepEqual(over.body, { error: t('answer.en.visitor-limit'), code: 'visitor_limit' });
    assert.equal((await askAs(a, { question: 'How do I contact you?' })).body.answer, 'Call 020-7946-0123.', 'questions have their own count');
    const [me] = await a.store.listAdmins();
    const p = await send(a, { preview_ask: await a.ctx.previewTickets.mintAsk(a.site.id, { id: me.id, epoch: me.session_epoch }) }, png('shot.png'));
    assert.equal(p.status, 200);
    assert.equal(p.body.attachment.name, 'shot.png');
    await a.ctx.answers.settled();
    assert.equal((await a.store.listConversations(a.site.id)).filter((r) => r.attachment).length, 1);
  } finally { await a.close(); }
});

test('an unverified upload spends the allowance; past it the needs-verification body', async () => {
  const a = await answerApp();
  try {
    await a.store.patchSettings({ turnstile_enabled: 'true', turnstile_site_key: 'k' });
    await a.store.setSecret('turnstile_secret', 's');
    for (let i = 0; i < 3; i++) assert.equal((await send(a, {}, png())).status, 200);
    const r = await send(a, { pass: 'v1.1.bad' }, png());
    assert.deepEqual(r.body, { error: t('api.error.ask.needs-verification'), code: 'needs_verification', sources: [] });
  } finally { await a.close(); }
});

/** A multipart body as a stream that counts the bytes the server pulls from it. */
function countedBody(m) {
  const counted = { pulled: 0 };
  const buf = Buffer.isBuffer(m.payload) ? m.payload : Buffer.from(m.payload);
  let at = 0;
  const stream = new Readable({
    read() {
      if (at >= buf.length) { this.push(null); return; }
      const c = buf.subarray(at, at + 65536);
      at += c.length;
      counted.pulled += c.length;
      this.push(c);
    },
  });
  return { stream, counted };
}

test('a body larger than the upload limit is refused with the upload refusal, and a refused site never has its body read', async () => {
  const a = await answerApp({ env: { MAX_UPLOAD_BYTES: String(1048576) } });
  try {
    const huge = multipart({}, [{ name: 'big.txt', bytes: Buffer.alloc(11 * 1048576, 0x61) }]);
    const r = await a.inject({ method: 'POST', url: `/api/tenants/${a.site.id}/upload`, headers: huge.headers, payload: huge.payload });
    assert.equal(r.statusCode, 413);
    assert.deepEqual(r.json(), { error: t('api.error.upload.too-large', { mb: 1 }), code: 'too_large' });
    const unknown = await a.inject({ method: 'POST', url: '/api/tenants/00000000-0000-4000-8000-000000000000/upload', headers: huge.headers, payload: huge.payload });
    assert.equal(unknown.statusCode, 404);
    assert.deepEqual(unknown.json(), { error: t('api.error.generic.unknown-tenant') });
    const sized = multipart({}, [{ name: 'big.txt', bytes: Buffer.alloc(3 * 1048576, 0x61) }]);
    const { 'content-length': _len, ...chunked } = sized.headers;
    const s = countedBody(sized);
    const over = await a.inject({ method: 'POST', url: `/api/tenants/${a.site.id}/upload`, headers: chunked, payload: s.stream });
    assert.equal(over.statusCode, 413);
    assert.equal(over.json().code, 'too_large');
    await a.store.updateTenant(a.site.id, { enabled: false });
    const off = countedBody(sized);
    const refused = await a.inject({ method: 'POST', url: `/api/tenants/${a.site.id}/upload`, headers: chunked, payload: off.stream });
    assert.equal(refused.json().code, 'disabled');
    assert.ok(off.counted.pulled <= 2 * 65536, `pulled ${off.counted.pulled} bytes for a refused site`);
  } finally { await a.close(); }
});

test('a turn that cannot be recorded removes its file; a file that cannot be removed never hides the store fault', async () => {
  const { chmod } = await import('node:fs/promises');
  for (const locked of [false, true]) {
    const a = await answerApp();
    const dir = join(a.dir, 'uploads');
    const answers = a.ctx.answers;
    const original = answers.writeTurn;
    answers.writeTurn = async () => {
      if (locked) await chmod(dir, 0o500);
      throw new Error('store write refused');
    };
    try {
      const r = await send(a, {}, png());
      assert.equal(r.status, 500);
      const log = a.lines.join('\n');
      assert.ok(log.includes('store write refused'), 'the store fault is what the request reports');
      assert.ok(!log.includes('EACCES') || log.includes('stored file not removed'), 'a removal failure is only a warning');
      if (!locked) assert.deepEqual(await readdir(dir), []);
    } finally {
      answers.writeTurn = original;
      await chmod(dir, 0o700).catch(() => {});
      await a.close();
    }
  }
});

test('property: bytes are kept as text only when they decode to text with no control character', async () => {
  const fc = (await import('fast-check')).default;
  const { sniffType, decodeTextBytes } = await import('../src/util/sniff.js');
  const control = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
  fc.assert(fc.property(fc.uint8Array({ minLength: 1, maxLength: 200 }), (raw) => {
    const type = sniffType(raw);
    if (type?.mime !== 'text/plain') return true;
    const text = decodeTextBytes(raw);
    return text !== null && !control.test(text);
  }), { numRuns: 2000 });
  const binary = Uint8Array.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00]);
  assert.equal(sniffType(binary), null, 'an executable header is not text');
});

test('a site whose stored files would pass its upload limit refuses further files, storing nothing', async () => {
  const big = [{ name: 'big.png', bytes: Buffer.concat([PNG, Buffer.alloc(600 - PNG.length, 1)]), type: 'image/png' }];
  const a = await answerApp({ env: { UPLOAD_SITE_MAX_BYTES: '1200' } });
  try {
    assert.equal((await send(a, {}, big)).status, 200);
    assert.equal((await send(a, {}, big)).status, 200);
    const r = await send(a, {}, big);
    assert.equal(r.status, 503);
    assert.deepEqual(r.body, { error: t('api.error.upload.paused'), code: 'uploads_paused' });
    assert.equal((await readdir(join(a.dir, 'uploads'))).length, 2);
    assert.equal(await a.store.countConversations(a.site.id), 2);
  } finally { await a.close(); }
});

test('the disk keeps its reserved share free: a file that would eat into it is refused', async () => {
  const { uploadRoom } = await import('../src/sites/upload-room.js');
  const config = { UPLOAD_DISK_RESERVE_PERCENT: 10, UPLOAD_SITE_MAX_BYTES: 1e12 };
  const store = { uploadBytes: async () => 0 };
  const disk = (freeBlocks) => async () => ({ blocks: 1000n, bavail: BigInt(freeBlocks), bsize: 4096n });
  const room = (free, size) => uploadRoom({ dir: '/x', siteId: 's', size, config, store, statfsOf: disk(free) });
  assert.equal(await room(500, 4096), true);
  assert.equal(await room(101, 4096), true, 'exactly the reserve left after the file');
  assert.equal(await room(100, 4096), false);
  assert.equal(await room(0, 1), false);
  assert.equal(await uploadRoom({ dir: '/x', siteId: 's', size: 1, config, store, statfsOf: async () => ({ blocks: 0, bavail: 0, bsize: 0 }) }), false, 'an unreadable disk size refuses');
});

test('a store fault reading the earlier questions keeps the file, acknowledges it and is logged', async () => {
  const a = await answerApp();
  try {
    await askAs(a, { question: 'Do you deliver?', session_id: 'fault-1' });
    const before = a.lines.length;
    a.store.listConversations = async () => { throw Object.assign(new Error('store down'), { code: 'ECONNRESET' }); };
    const r = await send(a, { session_id: 'fault-1' }, png());
    assert.equal(r.status, 200);
    assert.equal(r.body.answer, t('answer.en.attachment-received'));
    const logged = a.lines.slice(before).join('\n').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.ok(logged.some((l) => l.event === 'upload.questions-unread' && l.code === 'ECONNRESET'), 'the fault reached no log line');
  } finally { await a.close(); }
});

test('a preview upload is judged again after the body is read: a site switched off meanwhile refuses it as a visitor upload', async () => {
  const a = await answerApp();
  try {
    const [me] = await a.store.listAdmins();
    const ticket = await a.ctx.previewTickets.mintAsk(a.site.id, { id: me.id, epoch: me.session_epoch });
    const read = a.store.getTenant.bind(a.store);
    let calls = 0;
    // The first read is the check before the body; every later read finds the site switched off.
    a.store.getTenant = async (id) => { const s = await read(id); calls += 1; return s && calls > 1 ? { ...s, enabled: false } : s; };
    const p = await send(a, { preview_ask: ticket }, png('shot.png'));
    assert.equal(p.status, 503);
    assert.equal(p.body.code, 'disabled');
    a.store.getTenant = read;
  } finally { await a.close(); }
});
