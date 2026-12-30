// The reply built from a curated answer: its text verbatim, its link as the
// source, its file as an attachment with a public address, and
// the transcript form that keeps the file visible after the answer changes.
import { t } from './strings.js';

/** @param {any} a */
const inlineOf = (a) => a?.inline === true && String(a?.mime ?? '').toLowerCase() !== 'image/svg+xml';

/**
 * @param {{id:string}} site @param {any} o the curated answer @param {string|null} origin the Server Address
 */
export function curatedReply(site, o, origin) {
  const a = o.attachment && typeof o.attachment === 'object' ? o.attachment : null;
  const attachment = a && origin ? {
    name: typeof a.name === 'string' && a.name ? a.name : t('widget.attachment.default-name'),
    mime: String(a.mime ?? 'application/octet-stream'),
    size: Number(a.size) || 0,
    inline: inlineOf(a),
    url: `${origin}/api/tenants/${site.id}/answer-files/${o.id}`,
  } : null;
  const trace = { override_hit: true, override_id: o.id, found: true, ...(attachment ? { override_file: true } : {}) };
  return {
    answer: String(o.answer ?? ''),
    sources: typeof o.url === 'string' && o.url ? [o.url] : [],
    found: true, code: null, trace, curated: o, modelBuilt: false,
    ...(attachment ? { attachment } : {}),
  };
}

/**
 * The answer as stored in Chats: with a curated file appended as a Markdown link
 * whose label cannot close the link.
 * @param {{answer:string, attachment?:{name:string, url:string, inline:boolean}|null}} reply
 */
export function transcriptAnswer(reply) {
  const a = reply.attachment;
  if (!a) return reply.answer;
  const label = String(a.name).replace(/[[\]()]/g, '');
  return `${reply.answer}\n\n${a.inline ? '!' : ''}[${label}](${a.url})`;
}
