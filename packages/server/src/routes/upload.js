// POST /api/tenants/:id/upload: a visitor attaches one file to the conversation.
// The model never sees it; the reply is a fixed acknowledgement. Admission is
// the same admitVisitor as questions, on the upload cap; the
// file is written and the turn recorded inside the site's queue.
import { t } from '../../../core/src/strings.js';
import { networkOf } from '../../../core/src/ip.js';
import { isOpenNow, closedMessage } from '../../../core/src/hours.js';
import { admitVisitor } from '../../../core/src/admission.js';
import { storedFilename, acknowledgement, CAPTION_MAX, ACK_RECENT_TURNS } from '../../../core/src/answer-upload.js';
import { clientIp } from '../http/client.js';
import { parseMultipart, multipartLimit, limitMb } from '../http/multipart.js';
import { sniffType } from '../util/sniff.js';
import { unlinkAfter } from '../util/unlink-after.js';
import { writeUpload, ensureDir } from '../sites/files.js';
import { uploadRoom } from '../sites/upload-room.js';
import { servicesOf } from '../services/index.js';
import { sitesOf } from '../sites/index.js';
import { answersOf } from '../answers/service.js';
import { previewOf, sessionIdOf, siteForVisitor } from '../answers/visitor.js';
import { cutText } from '../../../core/src/cut.js';

/** @type {Record<string, {status:number, key:string}>} */
const PARSE_REFUSALS = {
  invalid_format: { status: 400, key: 'api.error.upload.invalid-format' },
  too_many_files: { status: 400, key: 'api.error.upload.one-file' },
};

/** The site as it stands now, or the refusal it now earns. @param {any} site */
function refusalOf(site) {
  if (!site) return [404, { error: t('api.error.generic.unknown-tenant') }];
  if (site.expires_at) return [403, { error: t('api.error.upload.not-available-in-demo'), code: 'not_available' }];
  if (site.enabled === false) return [503, { error: t('api.error.upload.switched-off'), code: 'disabled' }];
  return null;
}

/** This session's questions among the site's most recent turns. @param {any} store @param {string} siteId @param {string|null} sid @param {{afterAnswer:(event:string, step:() => Promise<unknown>) => Promise<void>}} answers */
async function sessionQuestions(store, siteId, sid, answers) {
  if (!sid) return [];
  /** @type {any[]} */
  let recent = [];
  // The earlier questions only shape the acknowledgement: unreadable, the file is still kept and acknowledged, and the fault is logged.
  await answers.afterAnswer('upload.questions-unread', async () => { recent = await store.listConversations(siteId, { limit: ACK_RECENT_TURNS }); });
  return recent.filter((r) => r.session_id === sid && !r.attachment).map((r) => String(r.question ?? ''));
}

/** The site's refusal before the body is read: unknown, demonstration, switched off or closed. */
async function siteRefusal(ctx, req) {
  const nowMs = servicesOf(ctx).now();
  const site = await siteForVisitor(ctx, String(req.params.id), nowMs);
  const early = refusalOf(site);
  if (early) return { refusal: early };
  if (!isOpenNow(site.hours, nowMs)) return { refusal: [503, { error: closedMessage(site.hours, { saved: false }), code: 'closed', closed: true }] };
  return { site };
}

export function routes(ctx) {
  const store = ctx.store;
  const limitBytes = () => ctx.config.MAX_UPLOAD_BYTES;
  const tooLarge = () => ({ status: 413, body: { error: t('api.error.upload.too-large', { mb: limitMb(limitBytes()) }), code: 'too_large' } });
  return [{
    method: 'POST', url: '/api/tenants/:id/upload', access: 'public', bodyLimit: multipartLimit(limitBytes()),
    config: { erTooLarge: tooLarge },
    preParsing: async (req, reply, payload) => {
      const checked = await siteRefusal(ctx, req);
      if (checked.refusal) return reply.code(checked.refusal[0]).send(checked.refusal[1]);
      req.erUploadSite = checked.site;
      return payload;
    },
    handler: async (req, reply) => {
      // A visitor's answer carries what the visitor sent (a pass, a signed turn): no cache keeps one.
      reply.header('Cache-Control', 'no-store');
      const sv = servicesOf(ctx);
      const site = req.erUploadSite;
      const parsed = parseMultipart(req.body, { maxFileBytes: limitBytes() });
      if (parsed.ok === false) {
        if (parsed.code === 'too_large') {
          const o = tooLarge();
          return reply.code(o.status).send(o.body);
        }
        const { status, key } = PARSE_REFUSALS[parsed.code];
        return reply.code(status).send({ error: t(key), code: parsed.code });
      }
      if (!parsed.file) return reply.code(400).send({ error: t('api.error.upload.no-file'), code: 'no_file' });
      const f = parsed.fields;
      const caption = typeof f.caption === 'string' ? cutText(f.caption, CAPTION_MAX) : '';
      const sessionId = sessionIdOf(f.session_id);
      const bytes = new Uint8Array(parsed.file.bytes);
      const type = sniffType(bytes, { maxText: limitBytes() });
      const unsupported = () => reply.code(415).send({ error: t('api.error.upload.unsupported-type'), code: 'unsupported_type' });
      if (await previewOf(ctx, site.id, false, f.preview_ask)) {
        // The site is read again and judged as on the visitor's path: one removed, switched off or closed since the request began is refused.
        const again = await siteRefusal(ctx, req);
        if (again.refusal) return reply.code(again.refusal[0]).send(again.refusal[1]);
        if (!type) return unsupported();
        const name = storedFilename(parsed.file.name, type.ext);
        const ack = acknowledgement({ caption, sessionQuestions: [], greeting: again.site.greeting, name: again.site.name });
        return { ok: true, answer: ack, attachment: { name, size: bytes.length } };
      }
      const admission = await admitVisitor({
        kind: 'upload', siteId: site.id, hours: null, demo: false, preview: false,
        network: networkOf(clientIp(req)), pass: typeof f.pass === 'string' ? cutText(f.pass, 4096) : null,
      }, { store: ctx.spendStore ?? sv.spendStore, breaker: sv.breaker, now: sv.now, log: ctx.log ?? null });
      try {
        if (admission.code === 'visitor_limit') return reply.code(429).send({ error: t('answer.en.visitor-limit'), code: 'visitor_limit' });
        if (admission.code === 'needs_verification') { await admission.refused(); return admission.refusal; }
        if (!type) return unsupported();
        const dir = sitesOf(ctx).uploadDir;
        const name = storedFilename(parsed.file.name, type.ext);
        const outcome = await ctx.siteLocks.siteWrite(store, site.id, async (fresh) => {
          const now = refusalOf(fresh);
          if (now) return { refused: now };
          await ensureDir(dir);
          if (!await uploadRoom({ dir, siteId: site.id, size: bytes.length, config: ctx.config, store })) {
            return { refused: [503, { error: t('api.error.upload.paused'), code: 'uploads_paused' }] };
          }
          // Nothing that can fail stands between the file and the turn that keeps it.
          const ack = acknowledgement({ caption, sessionQuestions: await sessionQuestions(store, site.id, sessionId, answersOf(ctx)), greeting: fresh.greeting, name: fresh.name });
          const id = await writeUpload(dir, bytes);
          let written = null;
          try {
            written = await answersOf(ctx).writeTurn(site.id, {
              channel: 'widget', question: caption || `[${name}]`, answer: ack, sources: [],
              trace: { attachment: true, provider: null }, override_hit: false, session_id: sessionId, closed: false,
              attachment: { id, name, mime: type.mime, inline: type.inline, size: bytes.length },
            });
          } finally {
            if (!written) await unlinkAfter(dir, [id], req.log);
          }
          return written ? { ack } : { refused: refusalOf(null) };
        });
        if (outcome.gone) return reply.code(404).send({ error: t('api.error.generic.unknown-tenant') });
        if (outcome.value.refused) return reply.code(outcome.value.refused[0]).send(outcome.value.refused[1]);
        await admission.spend();
        return { ok: true, answer: outcome.value.ack, attachment: { name, size: bytes.length }, ...(admission.reverify ? { reverify: true } : {}) };
      } finally {
        await admission.release();
      }
    },
  }];
}
