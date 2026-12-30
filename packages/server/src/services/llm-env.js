// The ten AI provider names and the platform: what the next start will use, and
// the fingerprint record (setting llm_env_over) that decides whether a platform
// value changed after the console saved the name. The record is renewed only
// once the settings file holds the value.
import { sha256Hex } from '../../../core/src/hmac.js';
import { withoutComment } from '../../../core/src/config.js';
import { applyEnvFile } from '../config/env-file.js';

export const LLM_NAMES = Object.freeze([
  'LLM_PROVIDER', 'LLM_MODEL', 'LLM_API_KEY', 'LLM_BASE_URL', 'CF_ACCOUNT_ID',
  'LLM_FALLBACK_PROVIDER', 'LLM_FALLBACK_MODEL', 'LLM_FALLBACK_API_KEY', 'LLM_FALLBACK_BASE_URL', 'LLM_FALLBACK_CF_ACCOUNT_ID',
]);
export const OVER_SETTING = 'llm_env_over';

/** First 32 hex characters of the SHA-256 of a platform value (absent reads as empty). */
export function fingerprint(value) { return sha256Hex(typeof value === 'string' ? value : '', 32); }

/** The text of one name as the configuration reader sees it: comment removed, trimmed. */
export function rawText(env, name) {
  const v = env && Object.prototype.hasOwnProperty.call(env, name) ? env[name] : undefined;
  return typeof v === 'string' ? withoutComment(v) : '';
}

/** The stored record: a prototype-safe map of name to fingerprint. */
export function readOver(stored) {
  const out = new Map();
  let obj = null;
  try { obj = typeof stored === 'string' ? JSON.parse(stored) : null; } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    obj = null; // a damaged record reads as no record
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const name of LLM_NAMES) {
    if (Object.prototype.hasOwnProperty.call(obj, name) && typeof obj[name] === 'string') out.set(name, obj[name]);
  }
  return out;
}

/** @param {Map<string,string>} over */
export function writeOver(over) { return JSON.stringify(Object.fromEntries([...over].sort())); }

/**
 * Names whose platform value no longer matches the recorded fingerprint, with
 * the platform value that now wins.
 * @param {Record<string,string|undefined>} processEnv @param {Map<string,string>} over
 */
export async function platformChanges(processEnv, over) {
  /** @type {Record<string,string>} */
  const out = {};
  for (const [name, fp] of over) {
    const v = processEnv[name];
    if ((await fingerprint(v)) !== fp) out[name] = typeof v === 'string' ? v : '';
  }
  return out;
}

/**
 * The environment the next start will assemble: the settings file over the
 * platform, then any platform value changed after the console's save. null
 * when the file cannot be read.
 * @param {{processEnv:Record<string,any>, settingsFile:ReturnType<import('../config/settings-file.js').createSettingsFile>,
 *   settingGet:(n:string)=>Promise<any>}} d
 */
export async function nextStartEnv(d) {
  const file = d.settingsFile.writable ? await d.settingsFile.read() : { ok: true, values: new Map(), exists: false };
  if (!file.ok) return null;
  const merged = applyEnvFile(d.processEnv, file.values);
  return { ...merged, ...(await platformChanges(d.processEnv, readOver(await d.settingGet(OVER_SETTING)))) };
}

/**
 * Start-up reconciliation (step 4): a platform value changed after the
 * console's save is applied, written into the settings file, and its
 * fingerprint renewed only after the write succeeded.
 * @param {{processEnv:Record<string,any>, env:Record<string,any>,
 *   settingsFile:ReturnType<import('../config/settings-file.js').createSettingsFile>,
 *   store:import('../store/interface.js').Store, log?:{warn:Function}|null}} d
 * @returns {Promise<{env:Record<string,any>, changed:string[]}>}
 */
export async function reconcileLlmEnv(d) {
  const settings = await d.store.getSettings();
  const over = readOver(settings[OVER_SETTING]);
  const changes = await platformChanges(d.processEnv, over);
  const names = Object.keys(changes);
  if (names.length === 0) return { env: d.env, changed: [] };
  const env = { ...d.env, ...changes };
  const w = await d.settingsFile.write(changes);
  if (!w.ok) {
    d.log?.warn({ names, code: w.code }, 'env file not written');
    return { env, changed: names };
  }
  for (const name of names) over.set(name, await fingerprint(d.processEnv[name]));
  await d.store.patchSettings({ [OVER_SETTING]: writeOver(over) });
  return { env, changed: names };
}
