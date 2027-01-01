// The provider form's own checks, apart from the screen that draws it.
import { keyNeeded } from '../../../core/src/llm-key-rule.js';

/**
 * Client-side checks of the provider form; returns {side.field: message}. A
 * stored key may be removed without a replacement, as the server allows.
 * @param {any} draft @param {string[]} providers @param {(key:string) => string} t
 */
export function validateDraft(draft, providers, t) {
  const errors = {};
  for (const side of ['primary', 'backup']) {
    const d = draft[side];
    if (side === 'backup' && !d.enabled) continue;
    if (!providers.includes(d.provider)) errors[side + '.provider'] = t('console.provider.form.error.provider');
    if (!d.model.trim()) errors[side + '.model'] = t('console.provider.form.error.model');
    if (d.provider === 'compat' && !/^https?:\/\/\S+$/i.test(d.base_url.trim())) errors[side + '.base_url'] = t('console.provider.form.error.base-url');
    if (d.provider === 'cloudflare' && !d.cf_account_id.trim()) errors[side + '.cf_account_id'] = t('console.provider.form.error.cf-account');
    const sent = { provider: d.provider, api_key: d.api_key.trim(), keep_key: d.keep_key, base_url: d.base_url.trim() };
    if (keyNeeded(sent, { key_set: d.key_set, provider: d.stored_provider, base_url: d.stored_base_url })) errors[side + '.api_key'] = t('console.provider.form.error.key');
  }
  return errors;
}

/** The draft built from GET /api/llm/config. */
export function draftFrom(cfg) {
  const side = (c, backup) => ({ provider: c.provider || '', model: c.model || '', base_url: c.base_url || '', cf_account_id: c.cf_account_id || '',
    api_key: '', keep_key: true, key_set: !!c.key_set, stored_provider: c.provider || '', stored_base_url: c.base_url || '', ...(backup ? { enabled: !!c.enabled } : {}) });
  return { primary: side(cfg.primary, false), backup: side(cfg.backup, true) };
}

/**
 * The body of a save. The backup is sent only when the operator changed it: a backup left as
 * the screen showed it, a half-configured one shown off included, keeps its stored settings.
 * @param {any} draft the form @param {any} saved the form as the server last gave it
 */
export function saveBody(draft, saved) {
  const side = (d) => ({ provider: d.provider, model: d.model.trim(), base_url: d.base_url.trim(), cf_account_id: d.cf_account_id.trim(),
    api_key: d.api_key.trim(), keep_key: d.keep_key });
  const touched = JSON.stringify(draft.backup) !== JSON.stringify(saved?.backup);
  return { primary: side(draft.primary), ...(touched ? { backup: { ...side(draft.backup), enabled: draft.backup.enabled } } : {}) };
}
