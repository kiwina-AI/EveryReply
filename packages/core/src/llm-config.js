// Construction rules of the model adapter: which provider answers first, which
// one is the armed backup, and the configuration error otherwise. Pure over the
// frozen configuration object; the primary's key never reaches the backup.
import { PROVIDER_ENDPOINTS } from './provider-endpoints.js';
import { LlmError, LLM_CODES } from './llm-error.js';
import { t } from './strings.js';
import { ACCOUNT } from './render.js';
import { SETTINGS } from './config-table.js';

export const PROVIDERS = Object.freeze([...(SETTINGS.find((s) => s.name === 'LLM_PROVIDER')?.values ?? [])]);

/**
 * @typedef {{provider:string, model:string, key:string|null, baseUrl:string,
 *   account:string|null, role:'primary'|'backup'}} Target
 * @typedef {{primary:Target|null, backup:Target|null, error:LlmError|null,
 *   diagnosis:{primary:string[], backup:string[]}}} LlmPlan
 */

/** @param {unknown} v */
function text(v) { return typeof v === 'string' && v.trim() !== '' ? v.trim() : null; }

/** A Cloudflare account identifier, or null when none is set or the one set cannot name an account: one rule with the renderer. @param {unknown} v */
function accountOf(v) { const a = text(v); return a && ACCOUNT.test(a) ? a : null; }

/** @param {string} provider @param {string|null} configured */
function baseFor(provider, configured) {
  if (configured) return configured.replace(/\/+$/, '');
  if (provider === 'compat') return '';
  return PROVIDER_ENDPOINTS[provider];
}

/** Missing pieces of one side, for the console. */
function missing(provider, model, key, account, baseUrl) {
  const out = [];
  // An unreadable provider is still a provider with no key when none is set: the Overview and the
  // sidebar both read the key's gap from here, whatever is wrong with the provider's name.
  if (!provider) { out.push('provider'); if (!key) out.push('key'); return out; }
  if (!model) out.push('model');
  if (!key && provider !== 'compat') out.push('key');
  if (provider === 'cloudflare' && !account) out.push('account');
  if (provider === 'compat' && !baseUrl) out.push('base_url');
  return out;
}

/**
 * The backup side: armed only with a supported provider, a model and its own
 * key (compat needs none). CF_API_TOKEN stands in only for a cloudflare backup.
 * @param {Readonly<Record<string, any>>} c
 */
function backupOf(c) {
  const provider = PROVIDERS.includes(c.LLM_FALLBACK_PROVIDER) ? c.LLM_FALLBACK_PROVIDER : null;
  const model = text(c.LLM_FALLBACK_MODEL);
  let key = text(c.LLM_FALLBACK_API_KEY);
  if (!key && provider === 'cloudflare') key = text(c.CF_API_TOKEN);
  const account = text(c.LLM_FALLBACK_CF_ACCOUNT_ID) !== null ? accountOf(c.LLM_FALLBACK_CF_ACCOUNT_ID) : accountOf(c.CF_ACCOUNT_ID);
  const baseUrl = provider ? baseFor(provider, text(c.LLM_FALLBACK_BASE_URL)) : '';
  const gaps = missing(provider, model, key, account, baseUrl);
  const target = gaps.length === 0
    ? /** @type {Target} */ ({ provider, model, key, baseUrl, account: provider === 'cloudflare' ? account : null, role: 'backup' })
    : null;
  return { target, gaps, named: Boolean(text(c.LLM_FALLBACK_PROVIDER)) };
}

/** @param {string} key @param {Record<string,string>} [p] */
function configError(key, p) { return new LlmError(t(key, p), { code: LLM_CODES.CONFIG, outage: false }); }

/**
 * Build the plan from the configuration. rawProvider is the LLM_PROVIDER text as
 * written, used only to name an unknown provider in the error.
 * @param {Readonly<Record<string, any>>} c
 * @param {string|null} [rawProvider]
 * @returns {LlmPlan}
 */
export function planLlm(c, rawProvider = null) {
  const raw = text(rawProvider);
  const provider = PROVIDERS.includes(c.LLM_PROVIDER) ? c.LLM_PROVIDER
    : (raw && !PROVIDERS.includes(raw.toLowerCase()) ? null : 'anthropic');
  const model = text(c.LLM_MODEL);
  const key = text(c.LLM_API_KEY);
  const account = accountOf(c.CF_ACCOUNT_ID);
  const baseUrl = provider ? baseFor(provider, text(c.LLM_BASE_URL)) : '';
  const b = backupOf(c);
  const diagnosis = { primary: missing(provider, model, key, account, baseUrl), backup: b.gaps };
  const backupAlone = (error) => (b.target
    ? { primary: null, backup: b.target, error: null, diagnosis }
    : { primary: null, backup: null, error, diagnosis });

  if (!provider) return { primary: null, backup: b.target, error: b.target ? null : configError('api.error.llm.config.unknown-provider', { name: raw ?? '' }), diagnosis };
  if (!key && provider !== 'compat') {
    return backupAlone(configError(b.named ? 'api.error.llm.config.no-key-backup' : 'api.error.llm.config.no-key'));
  }
  if (!model) return backupAlone(configError('api.error.llm.config.no-model'));
  if (provider === 'compat' && !baseUrl) return backupAlone(configError('api.error.llm.config.base-url'));
  if (provider === 'cloudflare' && !account) return backupAlone(configError('api.error.llm.config.cf-account'));
  /** @type {Target} */
  const primary = { provider, model, key, baseUrl, account: provider === 'cloudflare' ? account : null, role: 'primary' };
  return { primary, backup: b.target, error: null, diagnosis };
}
