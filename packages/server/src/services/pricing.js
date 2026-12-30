// The operator's own price as the System screen shows it (stored settings, else
// the environment; zero is a price), its save, and the published-list
// lookup for the configured primary and backup models.
import { validateOperatorPrice, lookupKeys, OPERATOR_CURRENCIES } from '../../../core/src/prices.js';
import { t } from '../../../core/src/strings.js';
import { rawText } from './llm-env.js';
import { plainDecimal } from '../../../core/src/spend-limit.js';
import { providerText, MODEL_MARKER, backupState } from './llm-view.js';
import { cutText } from '../../../core/src/cut.js';

/** An address for a view: any user name and password taken out, whether or not the address parses. @param {unknown} v */
export function shownAddress(v) {
  if (typeof v !== 'string') return v;
  try {
    const u = new URL(v);
    if (u.username || u.password) {
      u.username = '';
      u.password = '';
      return u.href;
    }
  } catch { /* not an address the parser reads; its user part is taken out below all the same */ }
  return withoutUserPart(v);
}

/**
 * The text with anything written before an @ in its host part taken out: after a scheme and its two slashes,
 * or from the start when there is none (user:secret@llm.example.com/v1 reads as llm.example.com/v1).
 * @param {string} v
 */
function withoutUserPart(v) {
  const scheme = /^[a-z][a-z0-9+.-]*:\/\/|^\/\//i.exec(v)?.[0] ?? '';
  const rest = v.slice(scheme.length);
  const at = /^[^/?#\s]*@/.exec(rest);
  return at ? scheme + rest.slice(at[0].length) : v;
}

/**
 * The rate the meter counts at, as the System screen shows it: one reading for both.
 * @param {import('./index.js').Services} sv @param {Readonly<Record<string,any>>} config
 */
export async function pricingView(sv, config) {
  const p = await sv.prices.operator();
  if (p) return { in: p.in, out: p.out, currency: p.currency };
  return { in: null, out: null, currency: cutText(String(config.PRICE_CURRENCY ?? 'USD'), 3).toUpperCase() || 'USD' };
}

/** The currency as typed: letters only, first 3, upper-cased, default USD; undefined when not text. */
export function typedCurrency(v) {
  if (v === undefined || v === null) return 'USD';
  if (typeof v !== 'string') return undefined;
  return cutText(v.replace(/[^A-Za-z]/g, ''), 3).toUpperCase() || 'USD';
}

/**
 * Validate a price save; the settings patch to write when valid.
 * @returns {{ok:boolean, error?:string, patch?:Record<string,string|null>}}
 */
export function planPriceSave(b) {
  const currency = typedCurrency(b.currency);
  const typeOk = (v) => v === undefined || v === null || typeof v === 'number' || typeof v === 'string';
  if (!typeOk(b.in) || !typeOk(b.out)) return { ok: false, error: t('api.error.pricing.invalid') };
  const v = validateOperatorPrice(b.in, b.out, currency ?? '?');
  if (!v.ok) return { ok: false, error: /** @type {any} */ (v).error };
  if (!v.price) {
    if (!currency || !OPERATOR_CURRENCIES.includes(currency)) return { ok: false, error: t('api.error.limits.currency', { currencies: OPERATOR_CURRENCIES.join(', ') }) };
    return { ok: true, patch: { price_in: null, price_out: null, price_currency: currency } };
  }
  return { ok: true, patch: { price_in: plainDecimal(v.price.in), price_out: plainDecimal(v.price.out), price_currency: v.price.currency } };
}

/** One lookup row. @param {Map<string, any>|null} list */
function lookupRow(role, provider, model, list, error) {
  const base = { role: t(role), provider, model: model || MODEL_MARKER };
  if (!model) return { ...base, found: false, reason: t('api.pricing.lookup.no-model') };
  if (!list) {
    const head = t('api.pricing.lookup.list-error', { detail: '' }).trim();
    return { ...base, found: false, reason: error?.startsWith(head) ? error : t('api.pricing.lookup.list-error', { detail: error ?? '' }).trim() };
  }
  for (const k of lookupKeys(provider || 'anthropic', model)) {
    const p = list.get(k);
    if (p) return { ...base, found: true, matched: k, in: p.in, out: p.out, currency: p.currency };
  }
  return { ...base, found: false, reason: t('api.pricing.lookup.not-listed', { model }) };
}

/** GET /api/system/pricing/lookup. @param {import('./index.js').Services} sv */
export async function pricingLookup(sv, config) {
  const env = sv.env;
  const sides = [{ role: 'api.pricing.lookup.role.primary', provider: providerText(env, 'LLM_PROVIDER'), model: rawText(env, 'LLM_MODEL') }];
  if (backupState(sv.llm.plan, env).complete) {
    sides.push({ role: 'api.pricing.lookup.role.backup', provider: providerText(env, 'LLM_FALLBACK_PROVIDER'), model: rawText(env, 'LLM_FALLBACK_MODEL') });
  }
  const list = sides.some((s) => s.model) ? await sv.prices.list({ wait: true }) : null;
  return {
    rows: sides.map((s) => lookupRow(s.role, s.provider, s.model, list, sv.prices.error)),
    // A configured address is shown without any user name or password written into it.
    source: shownAddress(config.PRICE_SOURCE_URL),
  };
}
