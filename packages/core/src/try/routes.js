// The Try routes as one runtime-neutral table: each handler takes a plain
// request and the host's wiring and returns {status, body, headers}. Both hosts
// register exactly these; a host adds only routing, authentication and its store.
import { t } from '../strings.js';
import { effectiveLimits, parseLimitsPatch } from './limits.js';
import { originAllowed, originRefused } from './origin.js';
import { runBuildGate } from './gate.js';
import { buildDemonstration } from './build.js';
import { takeDown } from './lifecycle.js';
import { recordTryEvent, statsReport, resetStats } from './stats.js';

/**
 * @typedef {{params:Record<string,string>, body:any, origin:string|null, clientAddress:string,
 *   caller:{scope:'full'|'read', actor:string}|null}} TryRequest
 * @typedef {{store:any, config:any, secret:string, now:() => number, siteverify:any,
 *   reader:{fetchPublic:Function, robotsFor:Function}, deleteSite:(id:string) => Promise<void>,
 *   nameExists?:(host:string) => Promise<boolean|null>, log:{info:Function, warn:Function},
 *   onHoneypot?:(client:string) => void}} TryDeps
 * @typedef {{status:number, body:any, headers?:Record<string,string>}} TryAnswer
 * @typedef {{name:string, method:'GET'|'POST'|'PUT', path:string, access:'public'|'read'|'full', admin:boolean,
 *   handler:(req:TryRequest, deps:TryDeps) => Promise<TryAnswer>}} TryRoute
 */

const NO_STORE = Object.freeze({ 'Cache-Control': 'no-store' });

/** The answer of a Try route while the feature is switched off. */
export function notFound() { return { status: 404, body: { error: t('api.error.generic.not-found') } }; }

/** The limits in force for this request (stored values re-read every time). @param {{store:any, config:any}} deps */
export async function limitsNow(deps) {
  return effectiveLimits(deps.config, await deps.store.getSettings());
}

/** @param {TryDeps} deps @param {(limits:any) => Promise<TryAnswer>} fn */
async function whenOn(deps, req, fn) {
  const limits = await limitsNow(deps);
  if (!limits.on) return notFound();
  if (!originAllowed(deps.config.TRY_ALLOWED_ORIGINS, req.origin)) return originRefused();
  return fn(limits);
}

/** @param {TryDeps} deps @param {any} limits @param {'full'|'read'|null} access */
async function report(deps, limits, access) {
  return { status: 200, body: await statsReport(deps.store, limits, deps.now(), access), headers: NO_STORE };
}

/** @type {TryRoute[]} */
export const TRY_ROUTES = [
  {
    name: 'build', method: 'POST', path: '/api/try', access: 'public', admin: false,
    async handler(req, deps) {
      const limits = await limitsNow(deps);
      const gate = await runBuildGate({ origin: req.origin, body: req.body, clientAddress: req.clientAddress }, { ...deps, limits });
      if ('answer' in gate) return gate.answer;
      return buildDemonstration({ origin: gate.origin, display: gate.display }, { ...deps, limits });
    },
  },
  {
    name: 'view', method: 'POST', path: '/api/try/view', access: 'public', admin: false,
    handler: (req, deps) => whenOn(deps, req, async () => {
      await recordTryEvent(deps.store, { kind: 'view' }, deps.now());
      return { status: 200, body: { ok: true } };
    }),
  },
  {
    name: 'remove', method: 'POST', path: '/api/try/:id/remove', access: 'public', admin: false,
    handler: (req, deps) => takeDown({ id: req.params.id, body: req.body, origin: req.origin }, deps),
  },
  {
    name: 'stats', method: 'GET', path: '/api/try/stats', access: 'read', admin: true,
    handler: (req, deps) => whenOn(deps, req, (limits) => report(deps, limits, req.caller?.scope === 'full' ? 'full' : 'read')),
  },
  {
    name: 'limits', method: 'PUT', path: '/api/try/limits', access: 'full', admin: true,
    handler: (req, deps) => whenOn(deps, req, async () => {
      const parsed = parseLimitsPatch(req.body);
      if (parsed.ok === false) return { status: 400, body: /** @type {any} */ (parsed).body };
      const patch = /** @type {any} */ (parsed).patch;
      await deps.store.patchSettings(patch);
      deps.log.info({ event: 'try.limits', by: req.caller?.actor ?? null, ...patch }, 'demonstration limits changed');
      return report(deps, await limitsNow(deps), null);
    }),
  },
  {
    name: 'reset', method: 'POST', path: '/api/try/stats/reset', access: 'full', admin: true,
    handler: (req, deps) => whenOn(deps, req, async (limits) => {
      await resetStats(deps.store, deps.now());
      deps.log.info({ event: 'try.reset', by: req.caller?.actor ?? null }, 'demonstration statistics reset');
      return report(deps, limits, null);
    }),
  },
];
