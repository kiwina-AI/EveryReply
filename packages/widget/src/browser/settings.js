// Reads window.__EVERYREPLY_CFG__ and the script's own address defensively: every
// field may be missing or of the wrong type, and none of them may throw.
import { t } from './text.js';

export const TENANT_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const TICKET_RE = /^[A-Za-z0-9_.-]{1,1000}$/;
const LATIN_LAST = /[A-Za-zÀ-ÖØ-öø-ɏ]$/;

const str = (v) => (typeof v === 'string' ? v : '');
const cut = (s, n) => Array.from(s).slice(0, n).join('');

/** Chat title: explicit title, else derived from the site name. */
export function chatTitle(title, name) {
  const explicit = str(title).trim();
  if (explicit) return explicit;
  const n = str(name).trim();
  if (!n) return t('widget.title.default');
  if (!LATIN_LAST.test(n)) return n;
  return t(/[sS]$/.test(n) ? 'widget.title.possessive-s' : 'widget.title.possessive', { name: n });
}

/** The first assistant bubble: closed message when closed, else the greeting. */
export function openingText(cfg) {
  const closedMsg = str(cfg.closed_message).trim();
  if (cfg.closed === true && closedMsg) return cut(closedMsg, 300);
  const greeting = str(cfg.greeting).trim();
  return greeting ? cut(greeting, 200) : t('widget.greeting.default');
}

/**
 * @param {any} raw window.__EVERYREPLY_CFG__
 * @param {string} scriptSrc the script's own absolute address
 */
export function readSettings(raw, scriptSrc) {
  const cfg = raw && typeof raw === 'object' ? raw : {};
  let url;
  try { url = new URL(scriptSrc); } catch { url = null; /* No usable script address: no widget. */ }
  const q = (k) => (url ? url.searchParams.get(k) || '' : '');
  const tenant = TENANT_RE.test(str(cfg.tenant)) ? str(cfg.tenant) : '';
  const api = url ? url.origin : '';
  const pa = q('pa').slice(0, 1000);
  return {
    tenant,
    api,
    frame: q('frame') === '1',
    preview: q('preview') === '1',
    pa: TICKET_RE.test(pa) ? pa : '',
    key: q('key').slice(0, 200),
    title: chatTitle(cfg.title, cfg.name),
    opening: openingText(cfg),
    closed: cfg.closed === true,
    accent: str(cfg.accent), onaccent: str(cfg.onaccent), accenttext: str(cfg.accenttext),
    side: /** @type {'left'|'right'} */ (cfg.position === 'left' ? 'left' : 'right'),
    icon: str(cfg.icon),
    bubbleImage: tenant && str(cfg.bubble_image) === `/api/tenants/${tenant}/bubble.png`
      ? api + str(cfg.bubble_image) : '',
    menu: Array.isArray(cfg.menu) ? cfg.menu.filter((m) => typeof m === 'string' && m.trim()) : [],
    sitekey: str(cfg.turnstile_sitekey),
    previewAsk: TICKET_RE.test(str(cfg.preview_ask)) ? str(cfg.preview_ask) : '',
    tryKey: str(cfg.try_key),
    notice: cut(str(cfg.notice), 200),
  };
}

/** data-bottom: an integer 0..400, else 20. */
export function readBottom(value) {
  const s = str(value).trim();
  if (!/^\d{1,3}$/.test(s)) return 20;
  const n = Number(s);
  return n <= 400 ? n : 20;
}

/** A random session id held in memory only. */
export function newSessionId() {
  try {
    if (globalThis.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch { /* randomUUID needs a secure context; the fallback below serves. */ }
  try {
    // getRandomValues needs no secure context: the id stays unguessable.
    const b = crypto.getRandomValues(new Uint8Array(16));
    return `s-${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
  } catch { /* no crypto at all; the id below still separates conversations. */ }
  // Still 128 bits, drawn one byte at a time.
  return `s-${Array.from({ length: 16 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('')}`;
}
