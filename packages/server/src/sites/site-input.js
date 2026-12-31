// Request values of the site routes: one reader per value, used by every
// route that takes it. A value of the wrong type is refused with the
// framework's 400 body before anything is read or written.
import { otherScheme, tryUrl, webUrl, linkUrl, PAGE_URL_MAX } from '../../../core/src/scope.js';
import { bodyObject, checkTypes } from '../services/request-shape.js';
import { cutText } from '../../../core/src/cut.js';

export const NAME_MAX = 60;
export const TITLE_MAX = 60;
export const GREETING_MAX = 200;
export const QUESTION_MAX = 300;
export const ANSWER_MAX = 2000;
export const LINK_MAX = 2048;
export const RETENTION_MAX = 3650;

/** The JSON body with declared field types checked. @param {any} req @param {Record<string,string>} types */
export function body(req, types) { return checkTypes(bodyObject(req), types); }

/** Text trimmed and cut, counting UTF-16 code units; '' for anything not text. @param {unknown} v @param {number} max */
export function cut(v, max) { return typeof v === 'string' ? cutText(v.trim(), max) : ''; }

/**
 * A site address as typed: trimmed, https:// prefixed without an http(s)
 * scheme, user name and password removed.
 * @param {unknown} raw @returns {{ok:true, url:string}|{ok:false, blank:boolean}}
 */
export function siteAddress(raw) {
  // Only a missing or empty address is blank: a value of another type is an invalid address.
  if (raw === undefined || raw === null) return { ok: false, blank: true };
  if (typeof raw !== 'string') return { ok: false, blank: false };
  const s = raw.trim();
  if (!s) return { ok: false, blank: true };
  // Another scheme is refused, never completed into some other address.
  if (otherScheme(s)) return { ok: false, blank: false };
  const withScheme = /^https?:\/\//i.test(s) ? s : 'https://' + s;
  const u = webUrl(withScheme);
  // A site address is a page address: no longer than any page the catalogue keeps.
  if (!u || !u.hostname || u.href.length > PAGE_URL_MAX) return { ok: false, blank: false };
  return { ok: true, url: u.href };
}

/** The host name of a stored site address, or null. @param {string} siteUrl */
export function hostName(siteUrl) { return tryUrl(siteUrl)?.hostname ?? null; }

/** A curated answer's link: kept only when it is an http(s) address. @param {unknown} v */
export function answerLink(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  // Kept as the one link maker keeps every link offered to a visitor: no user name or password, the page section kept.
  const u = /^https?:\/\//i.test(s) ? linkUrl(s) : null;
  return u && u.href.length <= LINK_MAX ? u.href : null;
}

/**
 * retention_days: a whole number 0..3650 (number or plain digits), null or
 * "forever"; anything else is refused.
 * @param {unknown} v @returns {{ok:true, days:number|null}|{ok:false}}
 */
export function retentionOf(v) {
  if (v === null || v === 'forever') return { ok: true, days: null };
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,4}$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= RETENTION_MAX ? { ok: true, days: n } : { ok: false };
}

/**
 * A page limit: a whole number (fractions floored, numeric text accepted) or
 * null / "default".
 * @param {unknown} v @param {number} max
 * @returns {{ok:true, limit:number|null}|{ok:false, reason:'not-whole'|'too-high'}}
 */
export function pageLimitOf(v, max) {
  if (v === null || v === 'default') return { ok: true, limit: null };
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isFinite(n) || Math.floor(n) < 1) return { ok: false, reason: 'not-whole' };
  if (Math.floor(n) > max) return { ok: false, reason: 'too-high' };
  return { ok: true, limit: Math.floor(n) };
}
