// The installation ceiling (quota key "global"): the stored console ceiling,
// else SPEND_LIMIT from the settings file, else the soft product default.
import { storedFlag } from './spend-store.js';
import { parseSetting, settingOf } from './config.js';

export const DEFAULT_CEILING = Object.freeze({ amount: 2, window: 'day', currency: 'USD' });
export const SEEN_SETTING = 'spend_limit_env_seen';

/**
 * @typedef {{key:string, amount:number, window:'day'|'month', currency:string,
 *   soft:boolean, source:'console'|'environment'|'default'|'try'|'tenant'}} Limit
 */

/** @param {Readonly<Record<string, any>>} c */
/** @returns {{off:true}|{off:false, amount:number, window:'day'|'month', currency:string}|null} */
function envCeiling(c) {
  const v = c.SPEND_LIMIT;
  if (v === 0) return { off: true };
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
    return { off: false, amount: v, window: c.SPEND_LIMIT_WINDOW === 'month' ? /** @type {'month'} */ ('month') : /** @type {'day'} */ ('day'), currency: (c.SPEND_LIMIT_CURRENCY || 'USD').slice(0, 3).toUpperCase() };
  }
  return null;
}

/**
 * The global ceiling in force, or null when none applies (only SPEND_LIMIT=0
 * with nothing stored). The soft default counts in the operator's price
 * currency when one is set.
 * @param {import('./spend-store.js').Quota|null} stored
 * @param {Readonly<Record<string, any>>} c
 * @param {string|null} operatorCurrency
 * @returns {Limit|null}
 */
export function resolveGlobal(stored, c, operatorCurrency) {
  if (stored && Number.isFinite(stored.amount)) {
    return { key: 'global', amount: stored.amount, window: stored.window === 'month' ? 'month' : 'day', currency: stored.currency, soft: false, source: 'console' };
  }
  const env = envCeiling(c);
  if (env?.off === true) return null;
  if (env && env.off === false) return { key: 'global', amount: env.amount, window: env.window, currency: env.currency, soft: false, source: 'environment' };
  return { key: 'global', ...DEFAULT_CEILING, currency: operatorCurrency ?? DEFAULT_CEILING.currency, soft: true, source: 'default' };
}

// SPEND_LIMIT (settings file) and the System-page ceiling write each other; the
// most recent modification wins. SEEN_SETTING holds the file's
// ceiling as last written or read. At start, a file ceiling unlike SEEN_SETTING
// was edited after the last console write, and it replaces the stored ceiling;
// a console write returns the values to put in the file and updates SEEN_SETTING.

/** @param {Readonly<Record<string, any>>} c */
function signatureOf(c) {
  const env = envCeiling(c);
  if (!env) return 'default';
  if (env.off === true) return 'off';
  return `${env.amount}/${env.window}/${env.currency}`;
}

/**
 * Run once at start.
 * @param {Readonly<Record<string, any>>} c
 * @param {import('./spend-store.js').SpendStore} store
 * @returns {Promise<'environment'|'unchanged'>}
 */
export async function reconcileSpendLimit(c, store) {
  const sig = signatureOf(c);
  const seen = await store.settingGet(SEEN_SETTING);
  if (seen === undefined || seen === null) {
    await store.settingSet(SEEN_SETTING, sig);
    return 'unchanged';
  }
  if (seen === sig) return 'unchanged';
  const env = envCeiling(c);
  await store.quotaSet('global', env && env.off === false ? { amount: env.amount, window: env.window, currency: env.currency } : null);
  await store.settingSet(SEEN_SETTING, sig);
  return 'environment';
}

/**
 * An amount as the settings file reads it back: plain decimal digits, never an
 * exponent (String(1e-7) is "1e-7", which the setting's reader refuses).
 * @param {number} n
 */
export function plainDecimal(n) {
  const s = String(n);
  const m = /^(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
  if (!m) return s;
  // The shortest digits that read back as n, with the point moved instead of an exponent.
  const digits = m[1] + (m[2] ?? '');
  const point = m[1].length + Number(m[3]);
  if (point <= 0) return `0.${'0'.repeat(-point)}${digits}`;
  if (point >= digits.length) return digits + '0'.repeat(point - digits.length);
  return `${digits.slice(0, point)}.${digits.slice(point)}`;
}

/**
 * A console write of the ceiling: store it and return the settings-file values
 * that must be written with it. null removes the stored ceiling and the file's.
 * @param {import('./spend-store.js').SpendStore} store
 * @param {{amount:number, window:'day'|'month', currency:string}|null} ceiling
 * @returns {Promise<Record<string, string>>}
 */
export async function writeConsoleCeiling(store, ceiling) {
  await store.quotaSet('global', ceiling);
  const file = ceiling
    ? { SPEND_LIMIT: plainDecimal(ceiling.amount), SPEND_LIMIT_WINDOW: ceiling.window, SPEND_LIMIT_CURRENCY: ceiling.currency }
    : { SPEND_LIMIT: '', SPEND_LIMIT_WINDOW: '', SPEND_LIMIT_CURRENCY: '' };
  // The signature the start will read from these file values: a zero ceiling reads as SPEND_LIMIT=0,
  // and the start must find it unchanged and keep the stored zero rather than lift the ceiling.
  const sig = signatureOf(Object.fromEntries(Object.entries(file).map(([k, v]) => [k, parseSetting(settingOf(k), v).value])));
  await store.settingSet(SEEN_SETTING, sig);
  return file;
}

/** Setting spend_backup_when_spent: unset means on. */
export function backupWhenSpent(stored) {
  return stored === undefined || stored === null ? true : storedFlag(stored);
}
