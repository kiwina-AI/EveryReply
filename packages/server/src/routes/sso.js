// Single sign-on with Google and Microsoft. Only the known provider paths are
// public; any other provider id reaches the hook as a credentialed route, so an
// anonymous caller gets 401 and a signed-in one the unknown_provider address.
import { t } from '../../../core/src/strings.js';
import { createDiscovery, ssoFetcher } from '../sso/discovery.js';
import { PROVIDER_IDS, publicSummary, statusOf } from '../sso/providers.js';
import { startHandler } from '../sso/start.js';
import { callbackHandler } from '../sso/callback.js';

const forbidden = () => ({ error: t('api.error.sso.change-admin-only') });

export function routes(ctx) {
  const fetcher = ssoFetcher(ctx);
  const discovery = createDiscovery({ ttlMs: ctx.config.SSO_DISCOVERY_TTL_MS, fetcher });
  const start = startHandler(ctx, discovery);
  const callback = callbackHandler(ctx, discovery, fetcher);

  const known = PROVIDER_IDS.flatMap((id) => [
    { method: 'GET', url: `/sso/${id}/start`, access: 'public', handler: (req, reply) => start(withProvider(req, id), reply) },
    { method: 'GET', url: `/sso/${id}/callback`, access: 'public', handler: (req, reply) => callback(withProvider(req, id), reply) },
  ]);

  return [
    ...known,
    { method: 'GET', url: '/sso/:provider/start', access: 'auth', handler: start },
    { method: 'GET', url: '/sso/:provider/callback', access: 'auth', handler: callback },
    {
      method: 'GET', url: '/api/sso', access: 'public',
      handler: async () => publicSummary(ctx.config, ctx.publicOrigin()),
    },
    {
      method: 'GET', url: '/api/sso/status', access: 'auth',
      adminOnly: { key: 'api.error.sso.status-admin-only' },
      handler: async (req) => statusOf(ctx.config, ctx.publicOrigin(), await ctx.store.getAdmin(req.erCaller.id)),
    },
    {
      method: 'POST', url: '/api/sso/unlink', access: 'auth',
      handler: async (req, reply) => {
        const admin = await accountOf(ctx.store, req.erCaller);
        if (!admin) return reply.code(403).send(forbidden());
        if (!admin.sso_provider) return { ok: true, linked: null };
        if (!admin.password_hash) {
          return reply.code(409).send({ error: t('api.error.sso.would-lock-out'), code: 'would_lock_out' });
        }
        const before = await ctx.store.unlinkAdminSso(admin.id);
        req.log.warn({ email: admin.email, provider: before?.sso_provider ?? admin.sso_provider, by: req.erCaller.kind }, 'sso identity unlinked');
        return { ok: true, linked: null };
      },
    },
  ];
}

/** The account the caller acts on: its own, or for a full key the only account. */
async function accountOf(store, caller) {
  if (caller?.kind === 'user') return store.getAdmin(caller.id);
  if (caller?.kind !== 'key' || caller.scope !== 'full') return null;
  const all = await store.listAdmins();
  return all.length === 1 ? all[0] : null;
}

/** Static provider paths carry the id the parametric ones read from params. */
function withProvider(req, id) {
  req.params = { ...(req.params ?? {}), provider: id };
  return req;
}
