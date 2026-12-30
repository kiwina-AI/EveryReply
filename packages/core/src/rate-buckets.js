// The product's per-minute buckets, once for every host: which paths
// each counts, the setting holding its limit, and the words or redirect of a
// refusal. Precedence is list order. A limit of 0 is off; the window is
// RATE_LIMIT_WINDOW_MS. Optional features add their own buckets after these.

/** @typedef {{name:string, match:(path:string) => boolean, setting:string, message?:string, redirect?:string}} Bucket */

const SEG = '[^/]+';
/** A path test compiled once, at load, never per request. */
const re = (/** @type {string} */ s) => { const r = new RegExp('^' + s + '$'); return (/** @type {string} */ p) => r.test(p); };

/** @type {ReadonlyArray<Readonly<Bucket>>} */
export const PRODUCT_BUCKETS = Object.freeze([
  { name: 'ask', match: re(`/api/tenants/${SEG}/ask`), setting: 'RATE_LIMIT_ASK', message: 'api.error.rate-limit.ask' },
  { name: 'pass', match: re(`/api/tenants/${SEG}/pass`), setting: 'RATE_LIMIT_PASS', message: 'api.error.rate-limit.ask' },
  { name: 'upload', match: re(`/api/tenants/${SEG}/upload`), setting: 'RATE_LIMIT_UPLOAD', message: 'api.error.rate-limit.upload' },
  { name: 'login', match: (p) => p === '/api/login' || p === '/api/password', setting: 'RATE_LIMIT_LOGIN', message: 'api.error.rate-limit.login' },
  { name: 'sso', match: re(`/sso/${SEG}/(start|callback)`), setting: 'RATE_LIMIT_SSO', redirect: '/?sso_error=rate_limited' },
  { name: 'setup', match: (p) => p === '/setup' || p === '/api/setup', setting: 'RATE_LIMIT_SETUP', message: 'api.error.rate-limit.setup' },
  // The public files a visitor's page loads (script, frame, bubble image, curated attachments); a browser shows no refusal text for them.
  { name: 'widget', match: ((files) => (p) => p === '/widget.js' || p === '/widget/frame' || files(p))(re(`/api/tenants/${SEG}/(bubble\\.png|answer-files/${SEG})`)), setting: 'RATE_LIMIT_WIDGET', message: 'api.error.rate-limit.ask' },
].map((b) => Object.freeze(b)));

/** The product's question bucket, which the Worker also applies to demonstration questions. */
export const ASK_BUCKET = /** @type {Readonly<Bucket>} */ (PRODUCT_BUCKETS.find((b) => b.name === 'ask'));
