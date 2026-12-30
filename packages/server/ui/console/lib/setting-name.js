// The phrase for a setting name a readout lists (LLM_MODEL and the like), or the
// setting's own name where the strings table has no phrase for it: a name the
// server lists never stops a screen from rendering.
import { t, hasString } from './t.js';

/** @param {string} name */
export function settingName(name) {
  const key = 'console.setting-name.' + String(name).toLowerCase().replace(/_/g, '-');
  return hasString(key) ? t(key) : String(name);
}

/** A provider's display name, or the provider's own name where the table has none for it. @param {string} provider */
export function providerName(provider) {
  const key = 'console.provider.name.' + String(provider);
  return hasString(key) ? t(key) : String(provider);
}
