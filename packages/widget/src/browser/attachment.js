// A curated answer's file inside the assistant bubble: a picture card when inline,
// else a chip with type tile, middle-truncated name and "TYPE · size".
// Built from text nodes only; drawn only for an http(s) address.
import { safeHttpUrl } from '../../../core/src/answer-links.js';
import { t } from './text.js';
import { el } from './dom.js';

export const NAME_MAX = 28;
export const EXT_MAX = 6;

/** Middle truncation to NAME_MAX characters, keeping an extension of up to EXT_MAX. */
export function truncateName(name) {
  const chars = Array.from(String(name));
  if (chars.length <= NAME_MAX) return chars.join('');
  const mark = t('widget.attachment.truncation-mark');
  const dot = chars.lastIndexOf('.');
  const extLen = dot > 0 ? chars.length - dot - 1 : 0;
  const ext = extLen >= 1 && extLen <= EXT_MAX ? chars.slice(dot) : [];
  const keep = NAME_MAX - ext.length - Array.from(mark).length;
  return chars.slice(0, keep).join('') + mark + ext.join('');
}

/** n B under 1024, whole KB under 1 MiB, else MB with one decimal. */
export function sizeLabel(size) {
  const n = Math.max(0, Math.floor(Number(size) || 0));
  if (n < 1024) return t('widget.attachment.size.bytes', { n });
  if (n < 1048576) return t('widget.attachment.size.kb', { n: Math.round(n / 1024) });
  return t('widget.attachment.size.mb', { n: (n / 1048576).toFixed(1) });
}

/** The type tile's text. */
export function typeLabel(mime, name) {
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('image/') && m.length > 6) {
    return t('widget.attachment.type.image', { subtype: m.slice(6).split(/[;+]/)[0].toUpperCase() });
  }
  if (m === 'application/pdf') return t('widget.attachment.type.pdf');
  if (m.startsWith('text/plain')) return t('widget.attachment.type.txt');
  const s = String(name || '');
  const dot = s.lastIndexOf('.');
  const ext = dot > 0 ? s.slice(dot + 1) : '';
  if (/^[A-Za-z0-9]{1,4}$/.test(ext)) return ext.toUpperCase();
  return t('widget.attachment.type.file');
}

/**
 * @param {{url?:unknown, name?:unknown, mime?:unknown, size?:unknown, inline?:unknown}} a
 * @returns {HTMLElement|null}
 */
export function buildAttachment(a) {
  if (!a || typeof a !== 'object') return null;
  const href = safeHttpUrl(typeof a.url === 'string' ? a.url : '');
  if (!href) return null;
  const name = typeof a.name === 'string' && a.name.trim() ? a.name : t('widget.attachment.default-name');
  const inline = a.inline === true && !/svg/i.test(String(a.mime || ''));
  const link = el('a', inline ? 'filecard' : 'filechip', { href, target: '_blank', rel: 'noopener noreferrer' });
  if (inline) {
    const img = el('img', '', { src: href, alt: name, loading: 'lazy' });
    link.appendChild(img);
    return link;
  }
  const type = typeLabel(a.mime, name);
  const tile = el('span', 'glyph');
  tile.textContent = type;
  const info = el('span', 'finfo');
  const fname = el('span', 'fname');
  fname.textContent = truncateName(name);
  const fmeta = el('span', 'fmeta');
  fmeta.textContent = t('widget.attachment.meta', { type, size: sizeLabel(a.size) });
  info.append(fname, fmeta);
  link.append(tile, info);
  return link;
}
