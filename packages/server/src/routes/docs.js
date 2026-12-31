// Uploaded documents: text extracted outside the site's queue, stored inside it
// (404 if the site went meanwhile), listed without chunks or bytes,
// the original served with the type sniffed from its bytes.
import { t } from '../../../core/src/strings.js';
import { isId } from '../../../core/src/ids.js';
import { sniffType, textCharset } from '../util/sniff.js';
import { parseMultipart, multipartLimit, limitMb } from '../http/multipart.js';
import { siteRoute, siteIdOf } from '../sites/site-route.js';
import { contentDisposition } from '../sites/files.js';
import { extractDocument, DOC } from '../sites/doc-extract.js';

const bad = (key, status = 400, p) => ({ reply: { status, body: { error: t(key, p) } } });
const PARSE = { invalid_format: 'api.error.upload.invalid-format', too_many_files: 'api.error.docs.one-file' };

/** The joined text of a document's chunks. @param {any} doc */
function textOf(doc) { return (doc.chunks ?? []).map((c) => c.text).join('\n\n'); }

export function routes(ctx) {
  const { store } = ctx;
  const docOf = async (req) => {
    const id = siteIdOf(req);
    return id && isId(req.params.docId) ? store.getDocument(id, String(req.params.docId).toLowerCase()) : null;
  };
  const unknown = (reply) => reply.code(404).send({ error: t('api.error.docs.unknown') });
  return [
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/docs', notFound: 'api.error.generic.unknown-tenant',
      bodyLimit: multipartLimit(DOC.maxBytes), tooLarge: () => bad('api.error.docs.too-large', 413, { mb: limitMb(DOC.maxBytes) }).reply,
      prepare: async (_site, _input, req) => {
        const p = parseMultipart(req.body, { maxFileBytes: DOC.maxBytes });
        if (p.ok === false) return p.code === 'too_large' ? bad('api.error.docs.too-large', 413, { mb: limitMb(DOC.maxBytes) }) : bad(PARSE[p.code]);
        if (!p.file) return bad('api.error.upload.no-file');
        const r = await extractDocument(p.file);
        if (r.ok === false) return { reply: { status: 400, body: { error: r.error } } };
        return { prepared: { file: p.file, chunks: r.chunks } };
      },
      commit: async (site, { prepared: { file, chunks } }) => {
        const row = await store.addDocument(site.id, {
          name: file.name, bytes: file.bytes.length, mimetype: file.declared || 'application/octet-stream',
          original: file.bytes.toString('base64'), chunks,
        });
        if (!row) return { status: 404, body: { error: t('api.error.generic.unknown-tenant') } };
        const { has_original: _h, ...shown } = row;
        return { body: shown };
      },
    }),
    {
      method: 'GET', url: '/api/tenants/:id/docs', access: 'auth',
      handler: async (req) => {
        const id = siteIdOf(req);
        return { docs: id ? await store.listDocuments(id) : [] };
      },
    },
    siteRoute(ctx, {
      method: 'DELETE', url: '/api/tenants/:id/docs/:docId', notFound: 'api.error.docs.unknown',
      commit: async (site, { req }) => {
        const r = isId(req.params.docId) ? await store.deleteDocument(site.id, String(req.params.docId).toLowerCase()) : null;
        return r ? { body: { deleted: true }, files: r.files } : { status: 404, body: { error: t('api.error.docs.unknown') } };
      },
    }),
    {
      method: 'GET', url: '/api/tenants/:id/docs/:docId/file', access: 'auth',
      handler: async (req, reply) => {
        const doc = await docOf(req);
        if (!doc) return unknown(reply);
        if (typeof doc.original !== 'string' || doc.original === '') return reply.code(404).send({ error: t('api.error.docs.original-missing') });
        const bytes = Buffer.from(doc.original, 'base64');
        const type = sniffType(bytes, { maxText: DOC.maxBytes });
        const download = req.query?.download === '1';
        reply.header('Content-Type', !type ? 'application/octet-stream' : type.mime === 'text/plain' ? `text/plain; charset=${textCharset(bytes)}` : type.mime);
        reply.header('Content-Disposition', contentDisposition(type && !download ? 'inline' : 'attachment', doc.name));
        reply.header('Content-Security-Policy', "sandbox; default-src 'none'");
        reply.header('X-Content-Type-Options', 'nosniff');
        return reply.code(200).send(bytes);
      },
    },
    {
      method: 'GET', url: '/api/tenants/:id/docs/:docId/text', access: 'auth',
      handler: async (req, reply) => {
        const doc = await docOf(req);
        if (!doc) return unknown(reply);
        const text = textOf(doc);
        if (req.query?.download === '1') {
          reply.header('Content-Type', 'text/plain; charset=utf-8');
          reply.header('Content-Disposition', contentDisposition('attachment', `${doc.name}.txt`));
          return reply.code(200).send(text);
        }
        return { name: doc.name, bytes: doc.bytes, chunk_count: doc.chunk_count, text };
      },
    },
  ];
}
