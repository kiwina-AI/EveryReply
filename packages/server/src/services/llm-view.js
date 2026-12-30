// What the console reads about the AI providers: the running configuration and
// the in-memory provider state (GET /api/llm), and the provider form as the next
// start and the running process see it (GET /api/llm/config). No key value is
// ever part of a view; only whether one is set.
import { PROVIDERS, planLlm } from '../../../core/src/llm-config.js';
import { readConfig } from '../../../core/src/config.js';
import { rawText } from './llm-env.js';

export const MODEL_MARKER = '(provider default)';

export const PRIMARY_NAMES = Object.freeze({ provider: 'LLM_PROVIDER', account: 'CF_ACCOUNT_ID', base_url: 'LLM_BASE_URL', model: 'LLM_MODEL' });
export const BACKUP_NAMES = Object.freeze({
  provider: 'LLM_FALLBACK_PROVIDER', model: 'LLM_FALLBACK_MODEL', key: 'LLM_FALLBACK_API_KEY',
  account: 'LLM_FALLBACK_CF_ACCOUNT_ID', base_url: 'LLM_FALLBACK_BASE_URL',
});
const SECRET_NAMES = ['LLM_API_KEY', 'LLM_FALLBACK_API_KEY', 'CF_API_TOKEN'];
const BACKUP_RAW = ['LLM_FALLBACK_PROVIDER', 'LLM_FALLBACK_MODEL', 'LLM_FALLBACK_API_KEY', 'LLM_FALLBACK_BASE_URL', 'LLM_FALLBACK_CF_ACCOUNT_ID'];

/** A provider name as written, lower-cased; '' when unset. */
export function providerText(env, name) { return rawText(env, name).toLowerCase(); }

/** The backup's state: complete, started (any backup name set), and missing setting names. */
export function backupState(plan, env) {
  const started = BACKUP_RAW.some((n) => rawText(env, n) !== '');
  const complete = plan.diagnosis.backup.length === 0;
  const missing = complete || !started ? [] : plan.diagnosis.backup.map((g) => BACKUP_NAMES[g]).filter(Boolean);
  return { complete, started, missing };
}

/** Missing primary settings in the contract's order; the model only when nothing else is missing. */
function primaryMissing(plan, providerSet) {
  const gaps = plan.diagnosis.primary;
  const out = ['provider', 'account', 'base_url'].filter((g) => gaps.includes(g)).map((g) => PRIMARY_NAMES[g]);
  if (out.length === 0 && providerSet && gaps.includes('model')) out.push(PRIMARY_NAMES.model);
  return out;
}

/**
 * GET /api/llm.
 * @param {{plan:import('../../../core/src/llm-config.js').LlmPlan, status:{snapshot:()=>object}}} llm
 * @param {Readonly<Record<string, any>>} config @param {Record<string, any>} env
 */
export function llmStatusView(llm, config, env) {
  const plan = llm.plan;
  const providerSet = PROVIDERS.includes(config.LLM_PROVIDER);
  const b = backupState(plan, env);
  const backupProvider = providerText(env, 'LLM_FALLBACK_PROVIDER');
  const primaryKey = rawText(env, 'LLM_API_KEY');
  return {
    primary: {
      provider: config.LLM_PROVIDER ?? 'anthropic',
      model: rawText(env, 'LLM_MODEL') || MODEL_MARKER,
      provider_set: providerSet,
      model_set: rawText(env, 'LLM_MODEL') !== '',
      key_set: primaryKey !== '',
      missing: primaryMissing(plan, providerSet),
    },
    fallback: b.complete ? { provider: backupProvider, model: rawText(env, 'LLM_FALLBACK_MODEL') } : null,
    fallback_incomplete: !b.complete && b.started ? { intended: backupProvider || null, missing: b.missing } : null,
    shares_key: Boolean(b.complete && primaryKey && plan.backup?.key === primaryKey),
    // Whether a question can reach a model at all: a usable primary, or a usable backup alone.
    answers_possible: Boolean(plan.primary || plan.backup),
    ...llm.status.snapshot(),
  };
}

/** One side of the provider form. @param {Record<string, any>} env @param {'primary'|'backup'} side */
export function formSide(env, side) {
  if (side === 'primary') {
    return {
      provider: providerText(env, 'LLM_PROVIDER'), model: rawText(env, 'LLM_MODEL'), base_url: rawText(env, 'LLM_BASE_URL'),
      cf_account_id: rawText(env, 'CF_ACCOUNT_ID'), key_set: rawText(env, 'LLM_API_KEY') !== '',
    };
  }
  const provider = providerText(env, 'LLM_FALLBACK_PROVIDER');
  return {
    provider, model: rawText(env, 'LLM_FALLBACK_MODEL'), base_url: rawText(env, 'LLM_FALLBACK_BASE_URL'),
    cf_account_id: rawText(env, 'LLM_FALLBACK_CF_ACCOUNT_ID') || rawText(env, 'CF_ACCOUNT_ID'),
    key_set: rawText(env, 'LLM_FALLBACK_API_KEY') !== '' || (provider === 'cloudflare' && rawText(env, 'CF_API_TOKEN') !== ''),
    // On only for a backup the next start can use: a half-configured backup shows off.
    enabled: provider !== '' && planLlm(configOf(env), rawText(env, 'LLM_PROVIDER') || null).diagnosis.backup.length === 0,
  };
}

/** The configuration a set of environment values gives. @param {Record<string, any>} env */
function configOf(env) {
  const r = readConfig(env);
  return r.config ?? r;
}

/**
 * GET /api/llm/config. next is null when the settings file cannot be read.
 * @param {{writable:boolean, restartable:boolean, next:Record<string,any>|null, running:Record<string,any>}} s
 */
export function llmConfigView(s) {
  const next = s.next ?? s.running;
  const primary = formSide(next, 'primary');
  const backup = formSide(next, 'backup');
  const running = formSide(s.running, 'primary');
  const runningBackup = formSide(s.running, 'backup');
  // A key replaced by another key differs too: compared here, never shown.
  const keysDiffer = SECRET_NAMES.some((n) => rawText(next, n) !== rawText(s.running, n));
  const pending = keysDiffer || JSON.stringify([primary, backup]) !== JSON.stringify([running, runningBackup]);
  return { writable: s.writable, restartable: s.restartable, primary, backup, running, pending };
}

