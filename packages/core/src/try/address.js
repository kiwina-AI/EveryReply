// The address a visitor typed on the Try page, judged by one rule on both
// hosts: trimmed, at most 300 characters, http or https (https when none),
// a dotted name or an IPv4 literal, reduced to the site's origin.
import { hostToUnicode } from './punycode.js';
import { URL_MAX } from './limits.js';
import { otherScheme } from '../scope.js';

const SCHEME = /^([a-z][a-z0-9+.-]*):\/\//i;
const LABEL = /^[a-z0-9-]+$/;
const FINAL = /^([a-z]{2,}|xn--[a-z0-9-]+)$/;
const QUAD = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Whether a parsed hostname is acceptable. @param {string} host */
export function acceptableHost(host) {
  if (QUAD.test(host)) return true;
  const labels = host.split('.');
  if (labels.length < 2 || labels.some((l) => !LABEL.test(l))) return false;
  return FINAL.test(labels[labels.length - 1]);
}

/**
 * @param {unknown} raw
 * @returns {{ok:true, origin:string}|{ok:false, entered:string}}
 *   origin: `scheme://host[:port]/`; entered: the trimmed input ('' when none)
 */
export function checkSiteAddress(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === '' || text.length > URL_MAX) return { ok: false, entered: text };
  // Another scheme is refused by the one rule, never completed into some other address.
  if (otherScheme(text)) return { ok: false, entered: text };
  const m = SCHEME.exec(text);
  let u;
  try { u = new URL(m ? text : `https://${text}`); } catch { return { ok: false, entered: text }; /* not an address */ }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, entered: text };
  if (!acceptableHost(u.hostname)) return { ok: false, entered: text };
  return { ok: true, origin: `${u.protocol}//${u.host}/` };
}

/** The host a demonstration is matched by (one rule with the stores). */
export { hostKey as demoHost } from '../store-rules.js';

/** The host as a person writes it (internationalised names in Unicode). @param {string} host */
export function displayHost(host) { return hostToUnicode(host); }
