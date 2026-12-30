// The two single sign-on providers and their configuration as it is in force:
// client id and secret from the settings, the Server Address from publicOrigin()
// (configuration file or System screen), reduced to its origin.
import { t, tn } from '../../../core/src/strings.js';
import { PROVIDER_ENDPOINTS } from '../../../core/src/provider-endpoints.js';

/**
 * @typedef {{id:'google'|'microsoft', label:string, clientId:string|null, clientSecret:string|null,
 *   tenant:string|null, discoveryUrl:string, origin:string|null, redirectUri:string|null,
 *   configured:boolean, missing:string[]}} Provider
 */

export const PROVIDER_IDS = Object.freeze(['google', 'microsoft']);
const PREFIX = { google: 'SSO_GOOGLE', microsoft: 'SSO_MICROSOFT' };

/** @param {unknown} id @returns {id is 'google'|'microsoft'} */
export function isProviderId(id) { return id === 'google' || id === 'microsoft'; }

const text = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** The Server Address as an http or https origin, or null. */
export function ssoOrigin(raw) {
  if (typeof raw !== 'string' || raw === '') return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch (err) {
    if (err instanceof TypeError) return null;
    throw err;
  }
}

/** Default discovery document address for a provider. */
export function defaultDiscovery(id, tenant) {
  if (id === 'google') return PROVIDER_ENDPOINTS.ssoGoogleDiscovery;
  return PROVIDER_ENDPOINTS.ssoMicrosoftDiscovery.split('{tenant}').join(encodeURIComponent(tenant ?? 'common'));
}

/**
 * Resolve one provider from the settings and the Server Address in force.
 * @param {Record<string, any>} config @param {string|null} publicOrigin @param {'google'|'microsoft'} id
 * @returns {Provider}
 */
export function providerOf(config, publicOrigin, id) {
  const p = PREFIX[id];
  const clientId = text(config[p + '_CLIENT_ID']);
  const clientSecret = text(config[p + '_CLIENT_SECRET']);
  const tenant = id === 'microsoft' ? text(config.SSO_MICROSOFT_TENANT) ?? 'common' : null;
  const origin = ssoOrigin(publicOrigin);
  const missing = [];
  if (!clientId) missing.push(p + '_CLIENT_ID');
  if (!clientSecret) missing.push(p + '_CLIENT_SECRET');
  if (!origin) missing.push('PUBLIC_URL');
  return {
    id, label: t('signin.sso.provider.' + id), clientId, clientSecret, tenant,
    discoveryUrl: text(config[p + '_DISCOVERY']) ?? defaultDiscovery(id, tenant),
    origin, redirectUri: origin ? `${origin}/sso/${id}/callback` : null,
    configured: missing.length === 0, missing,
  };
}

/** Every provider, in the fixed order. */
export function allProviders(config, publicOrigin) {
  return PROVIDER_IDS.map((id) => providerOf(config, publicOrigin, /** @type {any} */ (id)));
}

/** "A is not set." / "A and B are not set." / "A, B and C are not set."; null when complete. */
export function missingReason(names) {
  if (names.length === 0) return null;
  const and = t('console.limits.backup.note.missing.joiner');
  const list = names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + and + names[names.length - 1];
  return tn('api.sso.status.missing', names.length, { names: list });
}

/** GET /api/sso: only whether SSO is on and the configured providers' id and label. */
export function publicSummary(config, publicOrigin) {
  const providers = allProviders(config, publicOrigin).filter((p) => p.configured).map((p) => ({ id: p.id, label: p.label }));
  return { enabled: providers.length > 0, providers };
}

/** GET /api/sso/status for the signed-in administrator. Never carries a secret. */
export function statusOf(config, publicOrigin, admin) {
  const all = allProviders(config, publicOrigin);
  const linked = admin?.sso_provider && isProviderId(admin.sso_provider)
    ? { provider: admin.sso_provider, label: t('signin.sso.provider.' + admin.sso_provider) } : null;
  return {
    public_url: ssoOrigin(publicOrigin),
    enabled: all.some((p) => p.configured),
    providers: all.map((p) => ({ id: p.id, label: p.label, tenant: p.tenant, configured: p.configured,
      redirect_uri: p.redirectUri, reason: missingReason(p.missing) })),
    linked,
    has_password: Boolean(admin?.password_hash),
  };
}
