// What the server needs to serve the console: the document for GET / with its
// headers, and the static files the document loads.
// Runs on Node; the browser never loads this module.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { t } from '../../core/src/strings.js';

const UI = dirname(fileURLToPath(import.meta.url));
const CORE = join(UI, '..', '..', 'core');
/**
 * The folder of an installed package: the nearest folder above its resolved entry whose package.json
 * names it, whichever file the package's export conditions resolve to.
 * @param {string} name
 */
export function packageDir(name) {
  for (let d = dirname(fileURLToPath(import.meta.resolve(name))); d !== dirname(d); d = dirname(d)) {
    let own = null;
    try { own = JSON.parse(readFileSync(join(d, 'package.json'), 'utf8')).name; } catch { /* no package.json in this folder */ }
    if (own === name) return d;
  }
  throw new Error(`serve: the folder of ${name} was not found`);
}

const LIT = packageDir('lit-html');
const NODE_MODULES = dirname(LIT);
const CSS = readdirSync(join(UI, 'console', 'css')).filter((f) => f.endsWith('.css')).sort();


const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * The console document and its response headers.
 * @param {{https?: boolean}} [o]
 */
export function consoleDocument({ https = false } = {}) {
  const links = ['/ui/base.css', '/vendor/coloris/coloris.css', ...CSS.map((f) => '/ui/console/css/' + f)]
    .map((h) => `<link rel="stylesheet" href="${STATIC_PREFIX}${h}">`).join('');
  const body = '<!doctype html><html><head><meta charset="utf-8">' +
    `<title>${esc(t('console.document.title'))}</title>` +
    `<link rel="icon" href="${STATIC_PREFIX}/ui/assets/brand/kiwina-mark-44.png">` +
    '<meta name="viewport" content="width=device-width,initial-scale=1,minimum-scale=1">' +
    links + `<script type="module">${BOOT}</script></head><body></body></html>`;
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': CONSOLE_CSP,
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
    ...(https ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
  };
  return { body, headers };
}

const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png' };

// URL prefix -> directory or single file. Nothing else is served. Every file is
// also served under STATIC_PREFIX, which names this build's files: the document
// loads only those addresses, and a browser or cache holding another build's
// files can never mix them into this build's console.
const MOUNTS = [
  { prefix: '/ui/', dir: UI, allow: /^(base\.css|console\/[\w\-/]+\.(js|css)|assets\/(icons|brand)\/[\w\-]+\.(svg|png))$/ },
  { prefix: '/core/', dir: CORE, allow: /^(src\/(strings-table|answer-links|answer-tokens|escape|excludes|hours-day|scope|llm-key-rule|provider-gaps|question-max|cut|turnstile-fault|accent-contrast)\.js|strings\.json)$/ },
  { prefix: '/vendor/lit-html/', dir: LIT, allow: /^[\w\-/]+\.js$/ },
  { prefix: '/vendor/pell/', dir: join(NODE_MODULES, 'pell', 'dist'), allow: /^pell\.min\.js$/ },
  { prefix: '/vendor/turndown/', dir: join(NODE_MODULES, 'turndown', 'lib'), allow: /^turndown\.browser\.es\.js$/ },
  { prefix: '/vendor/coloris/', dir: join(NODE_MODULES, '@melloware', 'coloris', 'dist'), allow: /^(esm\/coloris\.js|coloris\.css)$/ },
];

/** Each address prefix and the directory it serves (for tools that load the browser modules outside a browser). */
export const MOUNT_DIRS = Object.freeze(MOUNTS.map((m) => ({ prefix: m.prefix, dir: m.dir })));

/** Every file the mounts serve, as [address, file], for the build fingerprint. */
function servedFiles() {
  const out = [];
  for (const m of MOUNTS) {
    const walk = (dir, rel) => {
      for (const n of readdirSync(dir).sort()) {
        const p = join(dir, n);
        const r = rel ? rel + '/' + n : n;
        if (statSync(p).isDirectory()) walk(p, r);
        else if (m.allow.test(r)) out.push([m.prefix + r, p]);
      }
    };
    walk(m.dir, '');
  }
  return out;
}

/** The fingerprint of the files this build serves: it changes whenever one of them does. */
export const STATIC_BUILD = (() => {
  const h = createHash('sha256');
  for (const [address, file] of servedFiles()) h.update(address).update('\0').update(readFileSync(file)).update('\0');
  return h.digest('hex').slice(0, 16);
})();
/** The address prefix of this build's files. */
export const STATIC_PREFIX = `/v/${STATIC_BUILD}`;

const BOOT = "document.documentElement.classList.toggle('stillness',matchMedia('(prefers-reduced-motion: reduce)').matches);" +
  `import('${STATIC_PREFIX}/ui/console/main.js');`;
const HASH = createHash('sha256').update(BOOT, 'utf8').digest('base64');

export const CONSOLE_CSP = "default-src 'self'; script-src 'self' 'sha256-" + HASH +
  "' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; " +
  "frame-src 'self' https://challenges.cloudflare.com; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

/**
 * Maps a request path to a file the console needs, or null. A path under
 * another build's prefix is null.
 * @param {string} urlPath path without query
 * @returns {{file: string, type: string, versioned: boolean}|null}
 */
export function consoleStatic(urlPath) {
  if (urlPath.startsWith('/v/')) {
    if (!urlPath.startsWith(STATIC_PREFIX + '/')) return null;
    const hit = consoleStatic(urlPath.slice(STATIC_PREFIX.length));
    return hit && { ...hit, versioned: true };
  }
  for (const m of MOUNTS) {
    if (!urlPath.startsWith(m.prefix)) continue;
    const rest = urlPath.slice(m.prefix.length);
    if (!m.allow.test(rest) || rest.includes('..')) return null;
    const file = join(m.dir, rest);
    try {
      const real = realpathSync(file);
      if (!real.startsWith(realpathSync(m.dir) + sep) || !statSync(real).isFile()) return null;
      return { file: real, type: TYPES[extname(real)] || 'application/octet-stream', versioned: false };
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }
  return null;
}
