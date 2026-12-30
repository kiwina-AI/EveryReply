// GET /sso/<provider>/start: checks in a fixed order, then the flow cookie
// and the redirect to the provider's authorization endpoint.
import { nowMs, nowS } from '../util/clock.js';
import { validateSetupToken } from '../auth/setup-token.js';
import { clientIp } from '../http/client.js';
import { providerOf, isProviderId } from './providers.js';
import { modeOf, newSecrets, setFlow, failureAddress } from './flow.js';

const one = (v) => (typeof v === 'string' ? v : '');

/**
 * @param {any} ctx @param {{get:(url:string)=>Promise<any>}} discovery
 */
export function startHandler(ctx, discovery) {
  return async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const id = req.params?.provider;
    const mode = modeOf(req.query?.mode);
    const fail = (code, asMode = mode) => reply.redirect(failureAddress(code, asMode), 302);
    if (!isProviderId(id)) return fail('unknown_provider', 'signin');
    const provider = providerOf(ctx.config, ctx.publicOrigin(), id);
    if (!provider.configured) {
      req.log.warn({ provider: id, missing: provider.missing }, 'sso refused: not configured');
      return fail('not_configured');
    }
    let adminId;
    let setupToken;
    if (mode === 'signup') {
      setupToken = one(req.query?.token);
      if (!(await validateSetupToken(ctx.store, setupToken, nowMs(ctx)))) {
        req.log.warn({ provider: id, client: clientIp(req) }, 'sso sign-up refused: setup link not valid');
        return fail('setup_closed', 'signin');
      }
    }
    if (mode === 'link') {
      const caller = await ctx.identify(req);
      const admin = caller?.kind === 'user' ? await ctx.store.getAdmin(caller.id) : null;
      if (!admin) return fail('sign_in_first', 'signin');
      if (admin.sso_provider && admin.sso_provider !== id) return fail('already_linked');
      adminId = admin.id;
    }
    let entry;
    try {
      entry = await discovery.get(provider.discoveryUrl);
    } catch (err) {
      req.log.warn({ provider: id, cause: String(err?.cause ?? err?.message) }, 'sso refused: provider unreachable');
      return fail('provider_unreachable');
    }
    const s = newSecrets();
    setFlow(ctx, req, reply, { p: id, v: s.verifier, n: s.nonce, s: s.state, m: mode,
      ...(adminId ? { a: adminId } : {}), ...(setupToken ? { k: setupToken } : {}) }, nowS(ctx));
    const to = new URL(entry.doc.authorization_endpoint);
    const params = { client_id: provider.clientId, redirect_uri: provider.redirectUri, response_type: 'code',
      scope: 'openid email profile', state: s.state, nonce: s.nonce, code_challenge: s.challenge,
      code_challenge_method: 'S256', prompt: 'select_account', response_mode: 'query' };
    for (const [k, v] of Object.entries(params)) to.searchParams.set(k, v);
    return reply.redirect(to.href, 302);
  };
}
