// Rules for action links (links riding beside page text): app-scheme rewrites,
// fallback labels (from the string table) and the action pattern used for ranking.
import { t } from './strings.js';

export const ACTION_LINKS_PER_PAGE = 400;
export const LABEL_MAX = 80;

const ACTION_WORDS = [
  'book', 'reserv', 'order', 'appoint', 'schedul', 'apply', 'buy', 'checkout', 'contact',
  'sign up', 'signup', 'register', 'waze', 'direction', 'navigat', 'whatsapp', 'menu', 'pdf',
  'brochure', 'catalog', 'price list', 'pricelist', 'download',
  'הזמ', 'הזמנ', 'רכיש', 'הרשמ', 'קבע', 'תיאום', 'צור קשר', 'שולחן', 'ניווט', 'מפה',
  'הוראות הגעה', 'ווטסאפ', 'וואטסאפ', 'תפריט', 'מחירון', 'קטלוג', 'חוברת', 'להורדה',
];

/** True when a label names something a visitor can do. @param {string} label */
export function isActionLabel(label) {
  const l = String(label).toLowerCase();
  if (ACTION_WORDS.some((w) => l.includes(w))) return true;
  return /maps?(?![a-z0-9])/.test(l);
}

/**
 * Stable ranking: action labels first in collection order, then the rest.
 * @template {{label:string}} T @param {T[]} links @returns {T[]}
 */
export function rankLinks(links) {
  const first = [];
  const rest = [];
  for (const l of links) (isActionLabel(l.label) ? first : rest).push(l);
  return first.concat(rest);
}

/**
 * A set of links holding each address under every distinct name it is given: a menu
 * and a call to action may send a visitor to one address under different names.
 * `add` answers whether the pair was new.
 */
export function linkNames() {
  const seen = new Set();
  /** @type {{url:string, label:string}[]} */
  const links = [];
  return {
    links,
    /** @param {string} url @param {string} label */
    add(url, label) {
      const key = JSON.stringify([url, label.trim().toLowerCase()]);
      if (seen.has(key)) return false;
      seen.add(key);
      links.push({ url, label });
      return true;
    },
  };
}

/**
 * The first `max` addresses, each under its first name, then at most `max` further
 * names of those addresses: a further name never takes the place of an address.
 * @template {{url:string}} T @param {T[]} links @param {number} max
 * @returns {{kept:T[], addresses:number, names:number, namesKept:number}} the links kept, and what there was to keep
 */
export function capLinks(links, max) {
  const all = new Set();
  const kept = new Set();
  const first = [];
  const further = [];
  for (const l of links) {
    if (!all.has(l.url)) {
      all.add(l.url);
      if (first.length < max) { kept.add(l.url); first.push(l); }
    } else if (kept.has(l.url)) further.push(l);
  }
  const names = further.slice(0, max);
  return { kept: first.concat(names), addresses: all.size, names: further.length, namesKept: names.length };
}

/**
 * Rewrite app schemes to their web addresses: waze:// and whatsapp://send.
 * @param {string} href
 */
export function rewriteAppScheme(href) {
  const h = href.trim();
  const lower = h.toLowerCase();
  if (lower.startsWith('waze://')) {
    const q = h.indexOf('?');
    const query = q >= 0 ? h.slice(q + 1) : '';
    return query ? 'https://waze.com/ul?' + query : 'https://waze.com/ul';
  }
  if (lower.startsWith('whatsapp://send')) {
    const q = h.indexOf('?');
    const params = new URLSearchParams(q >= 0 ? h.slice(q + 1) : '');
    const digits = (params.get('phone') ?? '').replace(/\D+/g, '');
    return 'https://wa.me/' + digits;
  }
  return h;
}

/** @type {[string[], string][]} */
const ICONS = [
  [['whatsapp'], 'whatsapp'],
  [['waze'], 'waze'],
  [['map-marker', 'map-pin', 'location-dot', 'directions'], 'map'],
  [['instagram'], 'instagram'],
  [['facebook'], 'facebook'],
  [['tiktok'], 'tiktok'],
  [['youtube'], 'youtube'],
];

/**
 * A label from font-icon classes (fa-*, fab-*, e-fab-*, fas-*), or ''.
 * @param {string[]} classes
 */
export function iconLabel(classes) {
  for (const c of classes) {
    const m = /^(?:e-fab|fab|fas|fa)-(.+)$/.exec(c.toLowerCase());
    if (!m) continue;
    for (const [words, key] of ICONS) if (words.some((w) => m[1].includes(w))) return label(key);
  }
  return '';
}

/** @param {string} key */
function label(key) { return t('answer.en.link-label.' + key); }

/**
 * A label from the destination's host and path, or ''.
 * @param {URL} u
 */
export function destinationLabel(u) {
  const key = destinationKey(u);
  return key ? label(key) : '';
}

/** @param {URL} u */
function destinationKey(u) {
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const path = u.pathname.toLowerCase();
  if (host === 'waze.com' || host === 'ul.waze.com') return 'waze';
  // Google's own map hosts only: its .com name, a country name of it, or its maps subdomain; never a look-alike.
  if ((/^(maps\.)?google\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(host) && (/^maps\./.test(host) || path === '/maps' || path.startsWith('/maps/')))
    || host === 'maps.app.goo.gl' || (host === 'goo.gl' && (path === '/maps' || path.startsWith('/maps/')))) return 'google-maps';
  if (['wa.me', 'wa.link', 'api.whatsapp.com', 'whatsapp.com'].includes(host)) return 'whatsapp';
  if (host === 'instagram.com') return 'instagram';
  if (host === 'facebook.com' || host === 'fb.me') return 'facebook';
  if (host === 'tiktok.com') return 'tiktok';
  if (host === 'youtube.com' || host === 'youtu.be') return 'youtube';
  return '';
}

/** Asset extensions never treated as pages. */
export const ASSET_EXT = Object.freeze(['.css', '.js', '.mjs', '.json', '.png', '.jpg', '.jpeg', '.gif', '.svg',
  '.webp', '.ico', '.woff', '.woff2', '.ttf', '.eot', '.mp4', '.webm', '.mp3', '.zip', '.pdf']);

/** True when the address's path ends in an asset extension. @param {URL} u */
export function isAsset(u) {
  const p = u.pathname.toLowerCase();
  return ASSET_EXT.some((e) => p.endsWith(e));
}
