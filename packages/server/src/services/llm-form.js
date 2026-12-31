// The provider form's save: validation of each side (the backup only when
// enabled), all errors together, and the names to write. A stored key is kept
// only for the provider, and for compat the server, it was saved for;
// a keyless compat backup never gets the primary's key.
import { PROVIDERS } from '../../../core/src/llm-config.js';
import { keyKept, keyNeeded } from '../../../core/src/llm-key-rule.js';
import { t } from '../../../core/src/strings.js';
import { rawText } from './llm-env.js';
import { formSide, providerText } from './llm-view.js';

/** @typedef {{side:'primary'|'backup', field:string, message:string}} FormError */

/** @param {unknown} v */
function str(v) { return typeof v === 'string' ? v.trim() : ''; }

/** One side as sent: strings trimmed, anything else blank; keep_key and enabled default true. */
export function readSide(input, isBackup) {
  const p = input && typeof input === 'object' && !Array.isArray(input) ? /** @type {any} */ (input) : {};
  return {
    provider: str(p.provider).toLowerCase(), model: str(p.model), base_url: str(p.base_url),
    cf_account_id: str(p.cf_account_id), api_key: str(p.api_key), keep_key: p.keep_key !== false,
    enabled: isBackup ? p.enabled !== false : true,
  };
}

/** An http:// or https:// URL with a host. */
function serverUrl(v) {
  if (!/^https?:\/\//i.test(v)) return false;
  try { return new URL(v).hostname !== ''; } catch (err) {
    if (err instanceof TypeError) return false; // not a URL
    throw err;
  }
}

/** The stored key of one side, if the next start would use one. */
function storedKey(next, side) {
  if (side === 'primary') return rawText(next, 'LLM_API_KEY');
  // A cloudflare backup with no key of its own is served by CF_API_TOKEN, which counts as its stored key.
  const own = rawText(next, 'LLM_FALLBACK_API_KEY');
  return own || (providerText(next, 'LLM_FALLBACK_PROVIDER') === 'cloudflare' ? rawText(next, 'CF_API_TOKEN') : '');
}

/** The stored side in the shape the shared key rule reads. */
const storedSide = (next, side) => { const f = formSide(next, side); return { key_set: storedKey(next, side) !== '', provider: f.provider, base_url: f.base_url }; };

/**
 * @param {ReturnType<typeof readSide>} s @param {'primary'|'backup'} side @param {Record<string,any>} next
 * @returns {FormError[]}
 */
function validateSide(s, side, next) {
  const errs = [];
  const err = (field, key) => errs.push({ side, field, message: t(key) });
  if (!PROVIDERS.includes(s.provider)) err('provider', 'api.error.llm.form.provider');
  if (!s.model) err('model', 'api.error.llm.form.model');
  if (s.provider === 'compat' && !serverUrl(s.base_url)) err('baseUrl', 'api.error.llm.form.base-url');
  if (PROVIDERS.includes(s.provider) && keyNeeded(s, storedSide(next, side))) {
    err('apiKey', 'api.error.llm.form.api-key');
  }
  if (s.provider === 'cloudflare' && !s.cf_account_id) err('cfAccountId', 'api.error.llm.form.cf-account');
  return errs;
}

/** The key value to write for a side, or undefined to leave the stored one. */
function keyValue(s, next, side) {
  if (s.api_key) return s.api_key;
  return keyKept(s, storedSide(next, side)) ? undefined : '';
}

/**
 * The server address to write for a side, or undefined to leave the stored one: compat writes the
 * address sent; another provider keeps an address configured for that same provider, and an address
 * set for a different provider is cleared, never sent to the new provider with its key.
 */
function baseUrlValue(s, next, side) {
  if (s.provider === 'compat') return s.base_url;
  return formSide(next, side).provider === s.provider ? undefined : '';
}

/** The five backup names for a sent backup: all blank when off, or when its key was removed while CF_API_TOKEN would stand in. */
function backupValues(b, next) {
  const key = b.enabled ? keyValue(b, next, 'backup') : '';
  const cfStandIn = b.provider === 'cloudflare' && rawText(next, 'CF_API_TOKEN') !== '';
  if (!b.enabled || (key === '' && !b.api_key && !b.keep_key && cfStandIn)) {
    return { LLM_FALLBACK_PROVIDER: '', LLM_FALLBACK_MODEL: '', LLM_FALLBACK_API_KEY: '', LLM_FALLBACK_BASE_URL: '', LLM_FALLBACK_CF_ACCOUNT_ID: '' };
  }
  return {
    LLM_FALLBACK_PROVIDER: b.provider, LLM_FALLBACK_MODEL: b.model,
    LLM_FALLBACK_BASE_URL: baseUrlValue(b, next, 'backup'),
    LLM_FALLBACK_CF_ACCOUNT_ID: b.provider === 'cloudflare' ? b.cf_account_id : '',
    LLM_FALLBACK_API_KEY: key,
  };
}

/**
 * Validate a save and list the names to write (only those whose value changes).
 * @param {{primary?:unknown, backup?:unknown}} body @param {Record<string,any>} next
 * @returns {{ok:boolean, errors?:FormError[], values?:Record<string,string>}}
 */
export function planSave(body, next) {
  const p = readSide(body?.primary, false);
  const sentBackup = body?.backup !== undefined;
  const b = readSide(body?.backup, true);
  const errors = [...validateSide(p, 'primary', next), ...(sentBackup && b.enabled ? validateSide(b, 'backup', next) : [])];
  if (errors.length) return { ok: false, errors };
  /** @type {Record<string,string|undefined>} */
  const want = {
    LLM_PROVIDER: p.provider, LLM_MODEL: p.model, LLM_BASE_URL: baseUrlValue(p, next, 'primary'),
    LLM_API_KEY: keyValue(p, next, 'primary'),
  };
  if (p.provider === 'cloudflare') want.CF_ACCOUNT_ID = p.cf_account_id;
  if (sentBackup) Object.assign(want, backupValues(b, next));
  /** @type {Record<string,string>} */
  const values = {};
  for (const [name, v] of Object.entries(want)) {
    if (v !== undefined && v !== rawText(next, name)) values[name] = v;
  }
  return { ok: true, values };
}
