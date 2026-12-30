// A server for the Preview and setup pages, booted through createContext and
// wireServer with the JSON store in a temp folder: one site, a signed-in
// administrator unless `admin: false`, the server's reader with a transport answering a fake
// shop.example.com, an injectable renderer and the route modules the suite
// names. Each test closes it.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { createContext, wireServer } from '../../src/server.js';
import { buildApp } from '../../src/http/app.js';
import { signToken, newSession } from '../../src/auth/session.js';
import { mintSetupToken, validateSetupToken } from '../../src/auth/setup-token.js';
import { READ_CODES, ReadError } from '../../../core/src/read-error.js';
import * as preview from '../../src/routes/preview.js';
import * as setupPage from '../../src/routes/setup-page.js';
import * as auth from '../../src/routes/auth.js';

export const SHOP = 'https://shop.example.com/';
export const SHOP_HTML = readFileSync(new URL('../../../widget/test/fixtures/shop.html', import.meta.url), 'utf8').replace('<!--WIDGET-->', '');
export const ADMIN_EMAIL = 'owner@example.com';
const NOBODY = '00000000-0000-4000-8000-000000000000';
const quiet = { warn() {}, info() {}, error() {}, debug() {} };
const NO_RENDERER = Object.freeze({ configured: false, render: async () => { throw new Error('no renderer'); } });

/** Create the administrator the way the setup link does. @param {any} store */
export async function addAdmin(store, email = ADMIN_EMAIL) {
  const claim = await validateSetupToken(store, await mintSetupToken(store, 60_000));
  const out = await store.claimSetup(claim, { email, password_hash: null });
  if (!out.ok) throw new Error(`administrator not created: ${out.code}`);
  return out.row;
}

/** A transport answering pages by path; robots.txt is absent. @param {Record<string,string>} pages */
export function shopTransport(pages) {
  return async ({ url }) => {
    const u = new URL(url);
    const body = pages[u.origin + u.pathname] ?? pages[u.pathname];
    return {
      status: body === undefined ? 404 : 200, statusText: body === undefined ? 'Not Found' : 'OK',
      headers: { get: (n) => (String(n).toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
      body: body ?? '',
    };
  };
}

/** Public addresses for every name except down.example.com, which does not exist. @param {string} host */
export async function fakeResolve(host) {
  if (host === 'down.example.com') throw new ReadError(READ_CODES.DNS, { url: host });
  return ['93.184.215.14'];
}

/**
 * @param {{env?:Record<string,string>, site?:{name?:string, site_url?:string}, admin?:boolean, pages?:Record<string,string>,
 *   renderer?:any, disk?:any, modules?:any[], extraModules?:any[], publicOrigin?:() => string|null}} [o]
 *   modules replaces the default route modules (auth, preview, setup page); extraModules adds to them
 */
export async function previewApp(o = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'er-preview-'));
  const env = { NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'silent', JSON_STORE_PATH: join(dir, 'store.json'), UPLOAD_DIR: join(dir, 'uploads'), ...(o.env ?? {}) };
  let site = null, admin = null;
  const ctx = await createContext(env, {
    logger: quiet,
    inject: { previewRenderer: o.renderer ?? NO_RENDERER, previewDisk: o.disk ?? null,
      fetchTransport: shopTransport(o.pages ?? { [SHOP]: SHOP_HTML }), resolve: fakeResolve },
    beforeContext: async (store) => {
      site = (await store.createTenant({ name: o.site?.name ?? 'Example Shop', site_url: o.site?.site_url ?? SHOP })).row;
      if (o.admin !== false) admin = await addAdmin(store);
    },
  });
  const { store, config } = ctx;
  if (o.publicOrigin) ctx.publicOrigin = o.publicOrigin;
  const modules = [...(o.modules ?? [auth, preview, setupPage]), ...(o.extraModules ?? [])].map((mod, i) => ({ name: String(i), mod }));
  const app = await buildApp(ctx, { routeModules: modules });
  const wired = await wireServer(ctx, app);
  /** A session cookie for the administrator, last active now. */
  const cookie = (uid = admin?.id ?? NOBODY, epoch = 1) => 'er_session=' + signToken(ctx.keys.session, newSession(uid, epoch, Math.floor(Date.now() / 1000)));
  return {
    app, ctx, store, config, site: site.id, admin, cookie,
    close: async () => { await wired.close(); await store.close(); await rm(dir, { recursive: true, force: true }); },
  };
}

/** The shell ticket in a shell document. @param {string} html */
export function ticketIn(html) {
  const m = /"t":"([A-Za-z0-9_.-]+)"/.exec(html);
  return m ? m[1] : null;
}
