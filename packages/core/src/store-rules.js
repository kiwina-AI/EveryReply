// Rules every store back end applies identically. Runtime-neutral:
// the JSON store, the Postgres store and the D1 store import these.
import { isId } from './ids.js';
import { cutText } from './cut.js';

/** Days are exact 86,400,000 ms days. */
export const DAY_MS = 86_400_000;
/** A key's use is recorded at most once per this interval. */
export const TOUCH_INTERVAL_MS = 60_000;
/** Longest stored conversation session id. */
export const SESSION_ID_MAX = 64;
/** Retention values above this are refused. */
export const RETENTION_MAX_DAYS = 3650;
/** Default retention of a new site. */
export const RETENTION_DEFAULT_DAYS = 30;

const QUOTA_KEY = /^[a-z]{1,20}(:[A-Za-z0-9._-]{1,100})?$/;
const PRUNABLE_PERIOD = /^\d{4}-\d{2}(-\d{2})?$/;

/** A row id as stored (lower-case), or null when the value names no row. */
export function normId(v) { return isId(v) ? /** @type {string} */ (v).toLowerCase() : null; }

/** @param {unknown} key */
export function isQuotaKey(key) { return typeof key === 'string' && QUOTA_KEY.test(key); }

/** Only day and month periods are ever pruned; `life` and anything else is kept. */
export function isPrunablePeriod(p) { return typeof p === 'string' && PRUNABLE_PERIOD.test(p); }

/** Whether a usage period is removed by a prune "earlier than before". */
export function periodPruned(period, before) {
  return isPrunablePeriod(period) && typeof before === 'string' && period < before;
}

/** @param {unknown} v */
export function isRetention(v) {
  return v === null || (Number.isInteger(v) && /** @type {number} */ (v) >= 0 && /** @type {number} */ (v) <= RETENTION_MAX_DAYS);
}

/**
 * The instant before which turns are purged, in ms, or null to keep forever.
 * @param {number|null|undefined} days @param {number} nowMs
 */
export function retentionCutoff(days, nowMs) {
  if (days === null || days === undefined) return null;
  if (!Number.isInteger(days) || days < 0) return null;
  return nowMs - days * DAY_MS;
}

/**
 * A console conversation id: a session id, or `solo:<turn id>`.
 * @returns {{session:string}|{solo:string}|null}
 */
export function parseConversationId(v) {
  if (typeof v !== 'string' || v === '') return null;
  if (v.startsWith('solo:')) {
    const id = normId(v.slice(5));
    return id ? { solo: id } : null;
  }
  return v.length <= SESSION_ID_MAX ? { session: v } : null;
}

/** Whether a use at nowMs records a new last-used time over lastIso. */
export function shouldTouch(lastIso, nowMs) {
  if (lastIso === null || lastIso === undefined) return true;
  const last = Date.parse(String(lastIso));
  return !Number.isFinite(last) || nowMs - last >= TOUCH_INTERVAL_MS;
}

/** Administrator user names are stored and looked up trimmed and lower-cased. */
export function canonEmail(v) { return typeof v === 'string' ? v.trim().toLowerCase() : ''; }

/** The host a temporary site is matched by: lower-case, without a leading `www.`. */
export function hostKey(siteUrl) {
  try { return new URL(String(siteUrl)).hostname.toLowerCase().replace(/^www\./, ''); }
  catch { return ''; /* an address that does not parse matches no host */ }
}

/** Attachment ids that may name a file on disk: server-minted UUIDs only. */
export function fileIdsOf(attachments) {
  const out = [];
  for (const a of attachments) {
    const id = a && typeof a === 'object' ? normId(/** @type {any} */ (a).id) : null;
    if (id) out.push(id);
  }
  return out;
}

/** Usage keys and prefixes removed with a site (decision 8, point 26). */
export function siteUsageKeys(siteId) {
  return {
    keys: [`tenant:${siteId}`, `try:asked:${siteId}`],
    prefixes: [`visitor:${siteId}:`, `visitor:upload:${siteId}:`, `unverified:${siteId}:`],
  };
}

/** Quota keys removed with a site. */
export function siteQuotaKeys(siteId) { return [`tenant:${siteId}`]; }

/** Money figures are summed and returned rounded to 12 decimals in every back end. */
export function money(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return 0;
  const r = Math.round(n * 1e12) / 1e12;
  return Number.isFinite(r) ? r : n;
}

/** A whole, non-negative token count. */
export function count(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** A change to a call counter: a whole number, 1 when absent; may be negative. */
export function callsDelta(v) {
  if (v === undefined || v === null) return 1;
  return Number.isInteger(v) && Math.abs(v) <= 1e9 ? v : 0;
}

/** A setting value as stored: text. Only strings, finite numbers and booleans are values. */
export function settingText(v) {
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}

/** Try log kinds; the Postgres column refuses a missing kind, every store does. */
export const TRY_LOG_KINDS = Object.freeze(['view', 'build', 'question']);

/** The question key two curated answers are duplicates by. */
export function questionKey(q) { return typeof q === 'string' ? q.trim().toLowerCase() : ''; }

/**
 * Normalise a time given as Date, epoch ms or ISO text to epoch ms, or null.
 * @param {unknown} v
 */
export function toMs(v) {
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
  return null;
}

/** ISO 8601 with milliseconds and Z, or null. */
export function toIso(v) {
  const ms = toMs(v);
  return ms === null ? null : new Date(ms).toISOString();
}

/** Patchable site fields: everything but the id, catalogue, retention and times. */
export const TENANT_PATCH_FIELDS = Object.freeze([
  'name', 'site_url', 'enabled', 'excludes', 'dismissed', 'greeting', 'site_links',
  'hours', 'bot_title', 'accent_color', 'widget_position', 'search_limit',
  'bubble_icon', 'bubble_image', 'robots_mode', 'expires_at',
]);

/**
 * The session id a turn is stored under: a non-empty string cut to
 * SESSION_ID_MAX, else null. Every store writes it through here, which keeps every stored session id
 * one that parseConversationId accepts and a conversation can be deleted by.
 * @param {unknown} v
 */
export function storedSessionId(v) {
  // An empty id is no session: the turn is a conversation of its own, deletable by its solo id.
  // A sent id never takes the form of a solo id, which names one turn rather than a conversation.
  return typeof v === 'string' && v !== '' ? cutText(v.replace(/^solo:/, 'solo_'), SESSION_ID_MAX) : null;
}
