// Curated answers: list, add, edit, menu flag (cap held under the site's queue),
// delete (row then file), the attached file (new file first, old
// file only after the row points away) and its public
// download. POST /api/tenants/:id/suggest belongs to the answering routes.
import { t } from '../../../core/src/strings.js';
import { isId } from '../../../core/src/ids.js';
import { sniffType } from '../util/sniff.js';
import { parseMultipart, multipartLimit, limitMb } from '../http/multipart.js';
import { unlinkAfter } from '../util/unlink-after.js';
import { siteRoute, siteIdOf } from '../sites/site-route.js';
import { sitesOf } from '../sites/index.js';
import { siteForVisitor } from '../answers/visitor.js';
import { writeUpload, readUpload, serveAttachment, storedFilename, ensureDir } from '../sites/files.js';
import { uploadRoom } from '../sites/upload-room.js';
import { body, answerLink, QUESTION_MAX, ANSWER_MAX } from '../sites/site-input.js';
import { cutText } from '../../../core/src/cut.js';

const err = (status, key, extra = {}) => ({ status, body: { error: t(key), ...extra } });

/** A question: text, trimmed, cut, not blank; anything else counts as missing. @param {unknown} v */
const questionOf = (v) => (typeof v === 'string' ? cutText(v.trim(), QUESTION_MAX) : '');
/** An answer: text with something other than spaces, cut, not trimmed. @param {unknown} v */
const answerOf = (v) => (typeof v === 'string' && v.trim() !== '' ? cutText(v, ANSWER_MAX) : '');

/** The refusal of a multipart body, as on the visitor upload route. */
function partRefusal(code, maxBytes) {
  if (code === 'too_large') return { status: 413, body: { error: t('api.error.upload.too-large', { mb: limitMb(maxBytes) }), code } };
  if (code === 'too_many_files') return err(400, 'api.error.upload.one-file', { code });
  return err(400, 'api.error.upload.invalid-format', { code: 'invalid_format' });
}

export function routes(ctx) {
  const { store, config } = ctx;
  const oid = (req) => (isId(req.params.oid) ? String(req.params.oid).toLowerCase() : null);
  return [
    {
      method: 'GET', url: '/api/tenants/:id/overrides', access: 'auth',
      handler: async (req) => {
        const id = siteIdOf(req);
        return { overrides: id ? await store.listOverrides(id) : [] };
      },
    },
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/overrides', notFound: 'api.error.generic.unknown-tenant', checkFirst: true,
      check: (req) => {
        const b = body(req, { question: 'any', answer: 'any', url: 'any' });
        const question = questionOf(b.question);
        const answer = answerOf(b.answer);
        if (!question || !answer) return { reply: err(400, 'api.error.overrides.required') };
        return { input: { question, answer, url: answerLink(b.url) } };
      },
      commit: async (site, { input }) => {
        const row = await store.addOverride(site.id, { ...input, origin: 'manual' });
        return row ? { body: row } : err(404, 'api.error.generic.unknown-tenant');
      },
    }),
    siteRoute(ctx, {
      method: 'PATCH', url: '/api/tenants/:id/overrides/:oid/menu', notFound: 'api.error.generic.unknown-tenant',
      check: (req) => ({ input: Boolean(body(req, { in_menu: 'any' }).in_menu) }),
      commit: async (site, { input, req }) => {
        const id = oid(req);
        const r = id ? await store.setOverrideMenu(site.id, id, input) : { ok: false, code: 'not_found' };
        const size = (await store.listOverrides(site.id)).filter((o) => o.in_menu).length;
        if (r.ok) return { body: { in_menu: input, menu_size: size } };
        if (r.code === 'menu_full') return { status: 409, body: { error: t('api.error.overrides.menu-full', { size: config.MENU_SIZE }), code: 'menu_full', menu_size: size } };
        return err(404, 'api.error.overrides.unknown-answer');
      },
    }),
    siteRoute(ctx, {
      method: 'PATCH', url: '/api/tenants/:id/overrides/:oid', notFound: 'api.error.overrides.unknown-override', checkFirst: true,
      check: (req) => {
        const b = body(req, { question: 'any', answer: 'any' });
        const hasQ = typeof b.question === 'string';
        const hasA = typeof b.answer === 'string';
        if (!hasQ && !hasA) return { reply: err(400, 'api.error.overrides.nothing-to-update') };
        const f = {};
        if (hasQ) f.question = questionOf(b.question);
        if (hasA) f.answer = answerOf(b.answer);
        if (f.question === '' || f.answer === '') return { reply: err(400, 'api.error.overrides.required') };
        return { input: f };
      },
      commit: async (site, { input, req }) => {
        const id = oid(req);
        const row = id ? await store.updateOverride(site.id, id, input) : null;
        return row ? { body: row } : err(404, 'api.error.overrides.unknown-override');
      },
    }),
    siteRoute(ctx, {
      method: 'DELETE', url: '/api/tenants/:id/overrides/:oid', notFound: 'api.error.overrides.unknown-override',
      commit: async (site, { req }) => {
        const id = oid(req);
        const r = id ? await store.deleteOverride(site.id, id) : null;
        return r ? { body: { deleted: true }, files: r.files } : err(404, 'api.error.overrides.unknown-override');
      },
    }),
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/overrides/:oid/attachment', notFound: 'api.error.generic.unknown-tenant',
      bodyLimit: multipartLimit(config.MAX_UPLOAD_BYTES), tooLarge: () => partRefusal('too_large', config.MAX_UPLOAD_BYTES),
      prepare: async (site, _input, req) => {
        const id = oid(req);
        if (!id || !(await store.getOverride(site.id, id))) return { reply: err(404, 'api.error.overrides.unknown-answer') };
        const max = config.MAX_UPLOAD_BYTES;
        const p = parseMultipart(req.body, { maxFileBytes: max });
        if (p.ok === false) return { reply: partRefusal(p.code, max) };
        if (!p.file) return { reply: err(400, 'api.error.upload.no-file', { code: 'no_file' }) };
        const type = sniffType(p.file.bytes, { maxText: max });
        if (!type) return { reply: err(415, 'api.error.overrides.attachment-unsupported', { code: 'unsupported_type' }) };
        return { prepared: { id, bytes: p.file.bytes, type, name: storedFilename(p.file.name, type.ext) } };
      },
      commit: async (site, { prepared: p, req }) => {
        const current = await store.getOverride(site.id, p.id);
        if (!current) return err(404, 'api.error.overrides.unknown-answer');
        const dir = sitesOf(ctx).uploadDir;
        await ensureDir(dir);
        const replaces = Number(current.attachment?.size) || 0;
        if (!await uploadRoom({ dir, siteId: site.id, size: p.bytes.length, config, store, replaces })) return { status: 503, body: { error: t('api.error.upload.paused'), code: 'uploads_paused' } };
        const fileId = await writeUpload(dir, p.bytes);
        const attachment = { id: fileId, name: p.name, mime: p.type.mime, inline: p.type.inline, size: p.bytes.length };
        let r = null;
        try {
          r = await store.setOverrideAttachment(site.id, p.id, attachment);
        } finally {
          if (!r) await unlinkAfter(dir, [fileId], req.log);
        }
        if (!r) return err(404, 'api.error.overrides.unknown-answer');
        return { body: { attachment }, files: r.files };
      },
    }),
    siteRoute(ctx, {
      method: 'DELETE', url: '/api/tenants/:id/overrides/:oid/attachment', notFound: 'api.error.overrides.unknown-answer',
      commit: async (site, { req }) => {
        const id = oid(req);
        const r = id ? await store.setOverrideAttachment(site.id, id, null) : null;
        return r ? { body: { deleted: true }, files: r.files } : err(404, 'api.error.overrides.unknown-answer');
      },
    }),
    {
      method: 'GET', url: '/api/tenants/:id/answer-files/:oid', access: 'public',
      handler: async (req, reply) => {
        const sites = sitesOf(ctx, req.server.log);
        const site = await siteForVisitor(ctx, String(req.params.id).toLowerCase(), sites.now());
        if (!site) return reply.code(404).send({ error: t('api.error.generic.unknown-tenant') });
        if (site.enabled === false) return reply.code(503).send({ error: t('api.error.upload.switched-off'), code: 'disabled' });
        const id = oid(req);
        const o = id ? await store.getOverride(site.id, id) : null;
        if (!o?.attachment) return reply.code(404).send({ error: t('api.error.answer-files.none') });
        const bytes = await readUpload(sites.uploadDir, o.attachment.id);
        if (!bytes) return reply.code(410).send({ error: t('api.error.attachments.gone') });
        return serveAttachment(reply, bytes, o.attachment, 'private, max-age=300', sniffType);
      },
    },
  ];
}
