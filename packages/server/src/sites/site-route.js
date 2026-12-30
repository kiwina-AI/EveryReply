// The way to register a write route on one site. The handler takes
// the site's lock, re-reads the site (404 when gone), runs the commit, unlinks
// the files of removed rows after the rows are gone, starts any follow-up
// work in the background. The stale-dismissal sweep after a write is the server hook.
import { isId } from '../../../core/src/ids.js';
import { t } from '../../../core/src/strings.js';
import { unlinkAfter } from '../util/unlink-after.js';
import { sitesOf } from './index.js';

/** Marker on every route built here; the tests enumerate routes by it. */
export const SITE_WRITE = 'erSiteWrite';

/**
 * @typedef {{status?:number, body?:any, files?:string[], later?:() => Promise<any>, raw?:boolean, headers?:Record<string,string>}} Outcome
 * @typedef {object} SiteRouteDef
 * @property {'POST'|'PUT'|'PATCH'|'DELETE'} method
 * @property {string} url                      begins /api/tenants/:id
 * @property {string} notFound                 string key of the 404 body
 * @property {boolean} [checkFirst]            run check before looking the site up
 * @property {(req:any, site:any) => ({reply:Outcome}|{input:any})} [check]  request shape, no I/O
 * @property {(site:any, input:any, req:any) => Promise<{reply:Outcome}|{prepared:any}>} [prepare]  outside the lock (network work)
 * @property {(site:any, x:{input:any, prepared:any, req:any}) => Promise<Outcome>} commit  inside the lock
 * @property {(x:{input:any, prepared:any}) => Promise<void>} [gone]  cleanup when the site went away
 * @property {number} [bodyLimit]
 * @property {() => Outcome} [tooLarge]        the refusal of a body over bodyLimit
 * @property {object} [schema]
 */

/** @param {any} reply @param {Outcome} o */
export function send(reply, o) {
  if (o.headers) for (const [k, v] of Object.entries(o.headers)) reply.header(k, v);
  return reply.code(o.status ?? 200).send(o.body);
}

/** The site id of a request, lower-cased, or null when it is not UUID-shaped. @param {any} req */
export function siteIdOf(req) {
  const id = req.params?.id;
  return isId(id) ? id.toLowerCase() : null;
}

/**
 * @param {any} ctx @param {SiteRouteDef} def @returns {import('../http/routes.js').Route & {bodyLimit?:number}}
 */
export function siteRoute(ctx, def) {
  const { store } = ctx;
  const notFound = () => ({ status: 404, body: { error: t(def.notFound) } });
  return /** @type {any} */ ({
    method: def.method, url: def.url, access: 'auth', schema: def.schema, bodyLimit: def.bodyLimit,
    config: { [SITE_WRITE]: true, ...(def.tooLarge ? { erTooLarge: def.tooLarge } : {}) },
    handler: async (req, reply) => {
      const sites = sitesOf(ctx, req.server.log);
      const id = siteIdOf(req);
      let site = null;
      if (!def.checkFirst) {
        site = id ? await store.getTenant(id) : null;
        if (!site) return send(reply, notFound());
      }
      const checked = def.check ? def.check(req, site) : { input: undefined };
      if ('reply' in checked) return send(reply, checked.reply);
      if (!site) {
        site = id ? await store.getTenant(id) : null;
        if (!site) return send(reply, notFound());
      }
      let prepared;
      if (def.prepare) {
        const p = await def.prepare(site, checked.input, req);
        if ('reply' in p) return send(reply, p.reply);
        prepared = p.prepared;
      }
      const x = { input: checked.input, prepared, req };
      const r = await ctx.siteLocks.siteWrite(store, /** @type {string} */ (id), (fresh) => def.commit(fresh, x));
      if (r.gone) {
        if (def.gone) await def.gone(x);
        return send(reply, notFound());
      }
      const out = r.value;
      if (out.files?.length) await unlinkAfter(sites.uploadDir, out.files, req.log);
      if (out.later) sites.learner.background('site follow-up failed', out.later);
      return send(reply, out);
    },
  });
}
