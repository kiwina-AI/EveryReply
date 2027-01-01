// Response security headers, one set per page kind, for Node and the Worker.
// No other module writes framing, CSP or referrer headers.

export const PAGE_KINDS = Object.freeze([
  'console', 'setup', 'preview-shell', 'preview-site', 'widget-frame', 'widget-script', 'api',
]);

const HTML = 'text/html; charset=utf-8';
const NOSNIFF = 'nosniff';
const HSTS = 'max-age=31536000';
const PERMISSIONS = 'camera=(), microphone=(), geolocation=(), payment=()';

/** The headers of a stored file served back (a document, an attachment, a bubble image): never run, never sniffed. */
export const STORED_FILE_HEADERS = Object.freeze({
  'X-Content-Type-Options': NOSNIFF,
  'Content-Security-Policy': "default-src 'none'; sandbox",
});

/** The headers of an uploaded document's original, in the contract's own directive order. */
export const DOCUMENT_FILE_HEADERS = Object.freeze({
  'Content-Security-Policy': "sandbox; default-src 'none'",
  'X-Content-Type-Options': NOSNIFF,
});

/** @param {string|undefined} hash base64 sha256 of the page's one inline script */
function scriptSource(hash) {
  if (typeof hash !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(hash)) {
    throw new Error('headers: a page with an inline script needs its sha256 hash');
  }
  return `'sha256-${hash}'`;
}

/** @param {string|undefined} origin */
function widgetOrigin(origin) {
  let u;
  try { u = new URL(String(origin)); } catch { throw new Error('headers: preview-site needs the widget origin'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('headers: widget origin must be http(s)');
  return u.origin;
}

/**
 * Headers for one page kind.
 * @param {string} kind one of PAGE_KINDS
 * @param {{https?: boolean, scriptHash?: string, widgetOrigin?: string}} [opts]
 *   https: the request arrived over https (adds HSTS where the contract asks for it);
 *   scriptHash: base64 sha256 of the inline script (console, setup, preview-shell);
 *   widgetOrigin: origin of the widget script (preview-site).
 * @returns {Record<string, string>}
 */
export function headersFor(kind, opts = {}) {
  const https = opts.https === true;
  switch (kind) {
    case 'console': return {
      'Content-Type': HTML,
      'Content-Security-Policy': `default-src 'self'; script-src 'self' ${scriptSource(opts.scriptHash)} https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; frame-src 'self' https://challenges.cloudflare.com; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`,
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': PERMISSIONS,
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': NOSNIFF,
      ...(https ? { 'Strict-Transport-Security': HSTS } : {}),
    };
    case 'setup': return {
      'Content-Type': HTML,
      'Content-Security-Policy': `default-src 'none'; script-src ${scriptSource(opts.scriptHash)}; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`,
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': NOSNIFF,
      ...(https ? { 'Strict-Transport-Security': HSTS } : {}),
    };
    case 'preview-shell': return {
      'Content-Type': HTML,
      'Content-Security-Policy': `default-src 'none'; script-src ${scriptSource(opts.scriptHash)}; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': NOSNIFF,
    };
    case 'preview-site': {
      const w = widgetOrigin(opts.widgetOrigin);
      return {
        'Content-Type': HTML,
        'Content-Security-Policy': `sandbox allow-scripts allow-popups allow-forms; default-src 'none'; img-src * data: blob:; style-src * 'unsafe-inline'; font-src * data:; media-src * data: blob:; script-src ${w}; connect-src ${w}; frame-src ${w}; child-src ${w}; form-action 'none'`,
        'X-Frame-Options': 'SAMEORIGIN',
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': NOSNIFF,
      };
    }
    // Framable by every page, a sandboxed (opaque-origin) one included: no
    // X-Frame-Options, no CSP, no frame-ancestors. Referrer hidden.
    case 'widget-frame': return {
      'Content-Type': HTML,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': NOSNIFF,
    };
    case 'widget-script': return {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': NOSNIFF,
    };
    case 'api': return {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': NOSNIFF,
    };
    default: throw new Error(`headers: unknown page kind ${kind}`);
  }
}

/**
 * Base64 sha256 of an inline script as the browser hashes it: line endings
 * normalised to \n and NUL read as U+FFFD. Web Crypto, identical on Node and Workers.
 * @param {string} text
 * @returns {Promise<string>}
 */
export async function inlineScriptHash(text) {
  const normal = String(text).replace(/\r\n?/g, '\n').replace(/\u0000/g, '�');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normal));
  let bin = '';
  for (const b of new Uint8Array(digest)) bin += String.fromCharCode(b);
  return btoa(bin);
}
