// The Limits screen: the global ceiling in force, its usage, the visitor
// question cap and what a spent budget means. Every field of a change is
// validated before anything is written (all or none). A console ceiling and
// SPEND_LIMIT in the settings file write each other.
import { resolveGlobal, backupWhenSpent, writeConsoleCeiling, SEEN_SETTING } from '../../../core/src/spend-limit.js';
import { periodOf } from '../../../core/src/spend-store.js';
import { visitorCap } from '../../../core/src/admission.js';
import { OPERATOR_CURRENCIES } from '../../../core/src/prices.js';
import { parseSetting, settingOf } from '../../../core/src/config.js';
import { t } from '../../../core/src/strings.js';
import { backupState } from './llm-view.js';
import { cutText } from '../../../core/src/cut.js';
import { createSiteLocks } from '../sites/site-write.js';

const { withSiteLock: inTurn } = createSiteLocks();

export const MAX_AMOUNT = 1_000_000_000;
const SPEND_NAMES = ['SPEND_LIMIT', 'SPEND_LIMIT_WINDOW', 'SPEND_LIMIT_CURRENCY'];

/** A usage row in the shape the console reads. */
export async function usageView(spendStore, key, window, nowMs) {
  const period = periodOf(window ?? 'day', nowMs);
  const u = (await spendStore.usageGet(key, period)) ?? {};
  return { period, cost: u.cost ?? 0, in: u.in ?? 0, out: u.out ?? 0, calls: u.calls ?? 0 };
}

/** The global ceiling in force (as /api/limits and /api/quotas/global report it). @param {import('./index.js').Services} sv */
export async function globalCeiling(sv) {
  const op = await sv.prices.operator();
  return resolveGlobal(await sv.spendStore.quotaGet('global'), sv.spendConfig, op?.currency ?? null);
}

/** @param {import('./index.js').Services} sv */
export async function limitsView(sv) {
  const g = await globalCeiling(sv);
  const b = backupState(sv.llm.plan, sv.env);
  return {
    spend: g ? { amount: g.amount, window: g.window, currency: g.currency } : null,
    spend_source: g ? g.source : null,
    usage: await usageView(sv.spendStore, 'global', g?.window, sv.now()),
    questions_per_visitor: visitorCap(await sv.spendStore.settingGet('visitor_questions_per_day')),
    backup_when_spent: b.complete && backupWhenSpent(await sv.spendStore.settingGet('spend_backup_when_spent')),
    backup_available: b.complete,
    backup_missing: b.missing,
  };
}

/** A currency as typed: first 3 characters upper-cased; one of the operator currencies or null. */
export function currencyOf(v) {
  if (v === undefined || v === null) return 'USD';
  if (typeof v !== 'string') return null;
  const c = cutText(v.trim(), 3).toUpperCase();
  return OPERATOR_CURRENCIES.includes(c) ? c : null;
}

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const fail = (field, key, p) => ({ ok: false, error: t(key, p), field });

/**
 * Validate a PUT /api/limits body completely.
 * @returns {{ok:boolean, error?:string, field?:string, spend?:any, cap?:number|null, backup?:boolean}}
 */
export function validateLimits(body, backupAvailable) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  /** @type {{ok:boolean, spend?:any, cap?:number|null, backup?:boolean}} */
  const out = { ok: true };
  if (has(b, 'spend')) {
    const s = b.spend;
    if (s === null) out.spend = null;
    else {
      if (!s || typeof s !== 'object' || Array.isArray(s)) return fail('spend', 'api.error.limits.spend-invalid');
      const a = s.amount;
      if (typeof a !== 'number' || !Number.isFinite(a) || a <= 0 || a > MAX_AMOUNT) return fail('spend', 'api.error.limits.spend-invalid');
      const currency = currencyOf(s.currency);
      if (!currency) return fail('spend', 'api.error.limits.currency', { currencies: OPERATOR_CURRENCIES.join(', ') });
      out.spend = { amount: a, window: s.window === 'month' ? 'month' : 'day', currency };
    }
  }
  if (has(b, 'questions_per_visitor')) {
    const q = b.questions_per_visitor;
    const n = typeof q === 'number' ? q : typeof q === 'string' && /^\s*\d+\s*$/.test(q) ? Number(q) : NaN;
    // Zero removes the cap however it is written: 0, "0", "00", empty or null.
    if (q === null || n === 0 || (typeof q === 'string' && q.trim() === '')) out.cap = null;
    else {
      if (!Number.isInteger(n) || n < 1 || n > 10_000) return fail('questions_per_visitor', 'api.error.limits.questions-invalid');
      out.cap = n;
    }
  }
  if (has(b, 'backup_when_spent')) {
    out.backup = b.backup_when_spent === true;
    if (out.backup && !backupAvailable) return fail('backup_when_spent', 'api.error.limits.backup-missing');
  }
  return out;
}

/**
 * Store a console ceiling and write it into the settings file. Without a
 * file, or when the file write fails, only the store changes and the record of
 * the file's ceiling is left as it was.
 * @param {import('./index.js').Services} sv @param {any} ceiling @param {{warn:Function}} log
 */
export function writeCeiling(sv, ceiling, log) {
  // One ceiling save at a time: the stored ceiling, its record, the settings file and the running copy
  // are written in one turn, never interleaved with another save.
  return inTurn('spend-ceiling', () => writeCeilingNow(sv, ceiling, log));
}

/** @param {any} sv @param {any} ceiling @param {any} log */
async function writeCeilingNow(sv, ceiling, log) {
  const seen = await sv.spendStore.settingGet(SEEN_SETTING);
  const stored = await sv.spendStore.quotaGet('global');
  /** @type {Record<string,string>} */
  let file;
  try {
    file = await writeConsoleCeiling(sv.spendStore, ceiling);
  } catch (err) {
    // A ceiling half written is put back whole: the stored ceiling and its record as they were.
    await sv.spendStore.quotaSet('global', stored ?? null);
    await sv.spendStore.settingSet(SEEN_SETTING, seen ?? null);
    throw err;
  }
  const w = await sv.settingsFile.write(file);
  if (w.ok) {
    for (const name of SPEND_NAMES) {
      const value = parseSetting(settingOf(name), file[name]).value;
      Object.defineProperty(sv.spendConfig, name, { value, writable: true, enumerable: true, configurable: true });
    }
    return;
  }
  if (w.code !== 'no_file') log.warn({ code: w.code }, 'env file not written');
  await sv.spendStore.settingSet(SEEN_SETTING, seen ?? null);
}
