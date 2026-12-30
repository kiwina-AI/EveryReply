// A server for the site routes: the JSON store in a temp folder, the route
// modules found in src/routes, a fake web behind the injected transport and
// resolver (no network), a signed-in administrator, a full key and a read key.
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { createContext, wireServer } from '../../src/server.js';

const quiet = { warn() {}, info() {}, error() {}, debug() {} };
import { buildApp } from '../../src/http/app.js';
import { mintSetupToken } from '../../src/auth/setup-token.js';
import { loadRouteModules } from '../../src/http/routes.js';
import { SITE_WRITE } from '../../src/sites/site-route.js';

/** The route modules this suite owns (every other module is left out of the app). */
export const SITE_MODULES = Object.freeze(['sites.js', 'site-settings.js', 'overrides.js', 'conversations.js', 'docs.js', 'overview.js', 'widget.js']);
const BASE_MODULES = ['auth.js', 'setup.js', 'keys.js'];

export const SITE = 'https://shop.example.com/';
const PW = 'Correct-Horse-9';

/** A page with a title and enough prose to be read. @param {string} title @param {string[]} [links] */
export function page(title, links = []) {
  const prose = `${title} is described here at length so that the page has readable text for the assistant to use. `.repeat(4);
  return `<!doctype html><html lang="en"><head><title>${title}</title></head><body><main><h1>${title}</h1><p>${prose}</p>`
    + links.map((l) => `<a href="${l}">${l}</a>`).join(' ') + '</main></body></html>';
}

/** A sitemap listing addresses. @param {string[]} urls */
export function sitemap(urls) {
  return `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${u}</loc></url>`).join('')}</urlset>`;
}

/** The default fake web: a shop with a sitemap of n pages. @param {number} n */
export function shopWeb(n = 4) {
  const urls = Array.from({ length: n }, (_, i) => `https://shop.example.com/page-${i + 1}`);
  const web = { 'https://shop.example.com/sitemap.xml': { body: sitemap(urls) }, 'https://shop.example.com/': { body: page('Example Shop home') } };
  urls.forEach((u, i) => { web[u] = { body: page(`Page ${i + 1} of the shop`) }; });
  return web;
}

/**
 * A transport answering from a map url -> {status, body, headers}; anything else 404.
 * @param {Record<string, any>} web
 */
export function fakeTransport(web) {
  const calls = [];
  const transport = async ({ url }) => {
    calls.push(url);
    const hit = typeof web[url] === 'function' ? await web[url]() : web[url];
    if (hit instanceof Error) throw hit;
    const a = hit ?? { status: 404, body: '' };
    const headers = new Headers(a.headers ?? {});
    return { status: a.status ?? 200, statusText: '', headers: { get: (k) => headers.get(k) }, body: new Response(a.body ?? '').body };
  };
  transport.calls = calls;
  return transport;
}

export async function tempDir() { return mkdtemp(join(tmpdir(), 'er-sites-')); }

/**
 * @param {{web?:Record<string, any>, env?:Record<string,string>, resolve?:(h:string)=>Promise<string[]>, signIn?:boolean}} [o]
 */
export async function sitesApp(o = {}) {
  const dir = await tempDir();
  const processEnv = { NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'silent', JSON_STORE_PATH: join(dir, 'store.json'), UPLOAD_DIR: join(dir, 'uploads'), ...(o.env ?? {}) };
  const web = o.web ?? shopWeb();
  const transport = fakeTransport(web);
  const ctx = await createContext(processEnv, { logger: quiet,
    inject: { fetchTransport: transport, resolve: o.resolve ?? (async () => ['93.184.216.34']) } });
  const { store, config } = ctx;
  const mods = (await loadRouteModules()).filter((m) => [...BASE_MODULES, ...SITE_MODULES].includes(m.name));
  const app = await buildApp(ctx, { routeModules: mods });
  const wired = await wireServer(ctx, app);
  await app.ready();
  const inject = (x) => app.inject(x);
  const out = {
    app, ctx, store, config, dir, web, transport, inject, cookie: '', fullKey: '', readKey: '', modules: mods,
    uploads: join(dir, 'uploads'),
    async files() { try { return (await readdir(join(dir, 'uploads'))).filter((f) => !f.endsWith('.tmp')); } catch { return []; /* no upload yet */ } },
    async idle() { await ctx.sites?.learner.idle(); },
    close: async () => { await wired.close(); await store.close(); await rm(dir, { recursive: true, force: true }); },
  };
  if (o.signIn !== false) {
    const s = await inject({ method: 'POST', url: '/api/setup', payload: { token: await mintSetupToken(store, 60_000), email: 'admin@example.com', password: PW } });
    out.cookie = String(s.headers['set-cookie'] ?? '').split(';')[0];
    const mk = async (scope) => (await inject({ method: 'POST', url: '/api/keys', headers: { cookie: out.cookie }, payload: { name: scope, scope } })).json().key;
    out.fullKey = await mk('full');
    out.readKey = await mk('read');
  }
  return out;
}

/** Credentials as request headers. */
export function as(a, who) {
  if (who === 'session') return { cookie: a.cookie };
  if (who === 'full') return { authorization: `Bearer ${a.fullKey}` };
  if (who === 'read') return { authorization: `Bearer ${a.readKey}` };
  return {};
}

/** Add the shop through the route; returns its id. */
export async function addSite(a, payload = { site_url: 'shop.example.com' }) {
  const r = await a.inject({ method: 'POST', url: '/api/tenants', headers: as(a, 'session'), payload });
  if (r.statusCode !== 200) throw new Error(`site not added: ${r.statusCode} ${r.body}`);
  await a.idle();
  return r.json().id;
}

/** Every route of this suite's modules, from the route table itself. @param {any} a */
export function siteRoutes(a) {
  const out = [];
  for (const m of a.modules) {
    if (!SITE_MODULES.includes(m.name)) continue;
    for (const r of m.mod.routes(a.ctx)) out.push({ module: m.name, method: r.method, url: r.url, access: r.access, siteWrite: Boolean(r.config?.[SITE_WRITE]) });
  }
  return out;
}

/** A multipart body with one file part and text fields. */
export function multipart(fields = {}, file = null, more = []) {
  const boundary = '----erTest' + randomBytes(6).toString('hex');
  const parts = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  for (const f of [file, ...more].filter(Boolean)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${f.name}"\r\nContent-Type: ${f.type ?? 'application/octet-stream'}\r\n\r\n`));
    parts.push(Buffer.from(f.bytes));
    parts.push(Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

/** A one-page PDF whose text is the given lines. @param {string[]} lines */
export function makePdf(lines) {
  const content = 'BT /F1 12 Tf 72 720 Td ' + lines.map((l, i) => (i ? '0 -16 Td ' : '') + '(' + l.replace(/[()\\]/g, '\\$&') + ') Tj').join(' ') + ' ET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offs = [];
  objs.forEach((ob, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${ob}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** The smallest PNG (1 x 1). */
export const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
