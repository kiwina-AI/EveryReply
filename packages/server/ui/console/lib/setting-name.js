// The phrase for a setting name a readout lists (LLM_MODEL and the like), or the
// setting's own name where the strings table has no phrase for it: a name the
// server lists never stops a screen from rendering.
import { t, hasString } from './t.js';

/** @param {string} name */
export function settingName(name) {
  const key = 'console.setting-name.' + String(name).toLowerCase().replace(/_/g, '-');
  return hasString(key) ? t(key) : String(name);
}
