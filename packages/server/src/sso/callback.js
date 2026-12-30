// GET /sso/<provider>/callback: always no-store, always clears the flow cookie,
// always a redirect. Checks run in a fixed order; each refusal is logged
// with its cause, never with token contents.
import { nowMs, nowS } from '../util/clock.js';
import { safeEqual } from '../../../core/src/safe-equal.js';
import { validateSetupToken } from '../auth/setup-token.js';
import { issueSession } from '../auth/issue.js';
import { clientIp } from '../http/client.js';
import { providerOf, isProviderId } from './providers.js';
import { readFlow, clearFlow, failureAddress, SUCCESS } from './flow.js';
import { obtainClaims } from './exchange.js';
import { identityOf } from './id-token.js';
import { cutText } from '../../../core/src/cut.js';

const one = (v) => (typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '');

/**
 * @param {any} ctx @param {any} discovery @param {(url:string, init?:object)=>Promise<any>} fetcher
 */
export function callbackHandler(ctx, discovery, fetcher) {
  const { store } = ctx;

  async function signin(req, reply, id, who) {
    const admin = await store.getAdminBySso(id, who.subject);
    if (!admin) {
      req.log.warn({ provider: id, email_claim: who.emailClaim }, 'sso refused: not_connected');
      return 'not_connected';
    }
    await store.touchAdminLogin(admin.id).catch((err) => req.log.warn({ err: err?.code }, 'last login not recorded'));
    issueSession(ctx, req, reply, admin);
    req.log.info({ provider: id, email: admin.email, email_claim: who.emailClaim }, 'sso sign-in');
    return null;
  }

  async function link(req, reply, id, who, flow) {
    const caller = await ctx.identify(req);
    const admin = caller?.kind === 'user' && caller.id === flow.a ? await store.getAdmin(caller.id) : null;
    if (!admin) {
      req.log.warn({ provider: id }, 'sso refused: sign_in_first');
      return 'sign_in_first';
    }
    if (admin.sso_provider && admin.sso_provider !== id) {
      req.log.warn({ provider: id, email: admin.email }, 'sso refused: already_linked');
      return 'already_linked';
    }
    const holder = await store.getAdminBySso(id, who.subject);
    const out = holder && holder.id !== admin.id ? { ok: false, code: 'conflict' } : await store.linkAdminSso(admin.id, id, who.subject);
    if (!out.ok) {
      req.log.warn({ provider: id, email: admin.email, cause: out.code }, 'sso refused: link_conflict');
      return out.code === 'not_found' ? 'sign_in_first' : 'link_conflict';
    }
    req.log.warn({ provider: id, email: admin.email, email_claim: who.emailClaim }, 'sso identity linked');
    return null;
  }

  async function signup(req, reply, id, who, flow) {
    const claim = await validateSetupToken(store, flow.k, nowMs(ctx));
    if (!claim) {
      req.log.warn({ provider: id, client: clientIp(req) }, 'sso refused: setup_closed');
      return 'setup_closed';
    }
    if (!who.email) {
      req.log.warn({ provider: id }, 'sso refused: no_email');
      return 'no_email';
    }
    const out = await store.claimSetup(claim, { email: who.email, password_hash: null, sso_provider: id, sso_subject: who.subject });
    if (!out.ok) {
      req.log.warn({ provider: id, client: clientIp(req) }, 'sso refused: setup_closed after the claim');
      return 'setup_closed';
    }
    issueSession(ctx, req, reply, out.row);
    req.log.warn({ provider: id, email: out.row.email, email_claim: who.emailClaim }, 'administrator created through sso');
    return null;
  }

  const BY_MODE = { signin, link, signup };

  /** Returns a failure code, or null after a success that set its own cookies. */
  async function decide(req, reply, id, flow) {
    if (!flow || flow.p !== id) {
      req.log.warn({ provider: isProviderId(id) ? id : null, flow: Boolean(flow) }, 'sso refused: not_started_here');
      return 'not_started_here';
    }
    const err = one(req.query?.error);
    if (err) {
      req.log.warn({ provider: id, error: cutText(err, 64) }, 'sso refused by the provider');
      return err === 'access_denied' ? 'cancelled' : 'refused';
    }
    if (!safeEqual(one(req.query?.state), flow.s)) {
      req.log.warn({ provider: id, client: clientIp(req) }, 'sso refused: state differs');
      return 'not_started_here';
    }
    const code = one(req.query?.code);
    if (!code) {
      req.log.warn({ provider: id }, 'sso refused: no code');
      return 'refused';
    }
    const provider = providerOf(ctx.config, ctx.publicOrigin(), /** @type {any} */ (id));
    if (!provider.configured) {
      req.log.warn({ provider: id, missing: provider.missing }, 'sso refused: not configured');
      return 'not_configured';
    }
    let claims;
    try {
      claims = await obtainClaims({ discovery, fetcher, provider, flow, code, nowS: nowS(ctx) });
    } catch (e) {
      req.log.warn({ provider: id, cause: cutText(String(e?.message ?? e), 200) }, 'sso refused: token');
      return 'refused';
    }
    return BY_MODE[flow.m](req, reply, id, identityOf(claims), flow);
  }

  return async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    clearFlow(ctx, req, reply);
    const flow = readFlow(ctx, req, nowS(ctx));
    const failed = await decide(req, reply, req.params?.provider, flow);
    return reply.redirect(failed ? failureAddress(failed, flow?.m) : SUCCESS[flow.m], 302);
  };
}
