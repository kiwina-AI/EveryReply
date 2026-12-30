// The model adapter: the only way to call a model. One 90-second deadline covers
// the primary and the backup together; an outage fails over once; every call
// that reached a provider is charged through meter.charge with the provider and
// model that answered. Errors leaving here carry redacted text only.
import { ADAPTERS } from './llm-providers.js';
import { LlmError, LLM_CODES, asLlmError } from './llm-error.js';
import { readModelJson } from './llm-json.js';
import { createProviderStatus } from './llm-status.js';
import { t } from './strings.js';
import { withoutKeys } from './text.js';
import { cutText } from './cut.js';

export const CHAIN_DEADLINE_MS = 90_000;

/**
 * @typedef {import('./llm-providers.js').LlmRequest & {kind?:'answer'|'pick'|null}} CompleteRequest
 * @typedef {{scope?:import('./meter.js').SpendScope|null, signal?:AbortSignal|null, onReach?:(() => void)|null}} CompleteOptions
 *   onReach: called once per attempt, just before a request is sent to a provider
 * @typedef {{text:string, value:any, truncated:boolean, salvaged:boolean, reason:string|null,
 *   usage:{input:number, output:number}|null, provider:string, model:string,
 *   role:'primary'|'backup', degraded:boolean, budgetBackup:boolean, primaryError:string|null, cost:number|null}} CompleteResult
 *   cost: what the meter charged for every attempt of this call, or null when nothing was charged
 */

/** @param {number} ms @param {AbortSignal|null|undefined} outer */
function signalFor(ms, outer) {
  const timer = AbortSignal.timeout(Math.max(1, ms));
  return outer ? AbortSignal.any([timer, outer]) : timer;
}

/**
 * @param {{plan:import('./llm-config.js').LlmPlan, fetch:import('./llm-providers.js').FetchFn,
 *   meter?:import('./meter.js').Meter|null, now?:() => number, log?:{warn:Function, error?:Function}|null,
 *   deadlineMs?:number, status?:ReturnType<typeof createProviderStatus>}} deps
 */
export function createLlm(deps) {
  const { plan, fetch } = deps;
  const meter = deps.meter ?? null;
  const now = deps.now ?? (() => Date.now());
  const deadlineMs = deps.deadlineMs ?? CHAIN_DEADLINE_MS;
  const status = deps.status ?? createProviderStatus(now);
  const log = deps.log ?? null;

  /**
   * @param {import('./llm-config.js').Target} target @param {CompleteRequest} req
   * @param {number} ms @param {CompleteOptions} opts @param {{budgetBackup:boolean, decision:any, cost:number|null}} ctx
   *   ctx.cost accumulates what the meter charged, including attempts that fail after the charge
   */
  async function attempt(target, req, ms, opts, ctx) {
    let reply;
    opts.onReach?.();
    try {
      reply = await ADAPTERS[target.provider](fetch, target, req, signalFor(ms, opts.signal));
    } catch (err) {
      throw asLlmError(err, target.provider, target.role);
    }
    if (meter && opts.scope) {
      try {
        const charged = await meter.charge(target.provider, target.model, reply.usage, {
          scope: opts.scope, role: target.role, budgetBackup: ctx.budgetBackup, decision: ctx.decision, baseUrl: target.baseUrl,
        });
        if (typeof charged?.cost === 'number') ctx.cost = (ctx.cost ?? 0) + charged.cost;
      } catch (err) {
        // the store refused the spending record; the provider answered and is
        // not in outage, so the reply stands and no backup is called
        (log?.error ?? log?.warn)?.call(log, { event: 'meter.charge-failed', provider: target.provider, model: target.model,
          error: cutText(withoutKeys(String(/** @type {any} */ (err)?.message ?? err)), 300) });
      }
    }
    let value = null, truncated = reply.truncated, salvaged = false;
    if (req.schema || req.kind) {
      try {
        const r = readModelJson(reply.text, req.kind ?? null);
        value = r.value; truncated = truncated || r.truncated; salvaged = r.salvaged;
      } catch (err) {
        throw asLlmError(err, target.provider, target.role);
      }
    }
    return { reply, value, truncated, salvaged };
  }

  /**
   * @param {CompleteRequest} req @param {CompleteOptions} [opts]
   * @returns {Promise<CompleteResult>}
   */
  async function complete(req, opts = {}) {
    if (plan.error) throw plan.error;
    const started = now();
    let decision = null;
    if (meter && opts.scope) {
      decision = await meter.check(opts.scope, plan);
      if (decision.mode === 'refuse') {
        throw new LlmError(t('api.error.ask.quota-exceeded'), { code: LLM_CODES.QUOTA, outage: false, status: null, reason: decision.reason });
      }
    }
    const budgetBackup = decision?.mode === 'budget_backup';
    const chain = (budgetBackup ? [plan.backup] : [plan.primary, plan.backup]).filter(Boolean);
    // Nothing left to ask: a spent ceiling with no backup is the ceiling's refusal.
    if (chain.length === 0) throw new LlmError(t('api.error.ask.quota-exceeded'), { code: LLM_CODES.QUOTA, outage: false, status: null, reason: decision?.reason ?? null });
    /** @type {LlmError|null} */
    let primaryErr = null;
    const spent = { budgetBackup, decision, cost: /** @type {number|null} */ (null) };
    for (let i = 0; i < chain.length; i++) {
      const target = chain[i];
      const left = deadlineMs - (now() - started);
      if (i > 0 && left <= 0) break;
      try {
        const r = await attempt(target, req, left, opts, spent);
        status.answered(target.provider, target.role);
        return {
          text: r.reply.text, value: r.value, truncated: r.truncated, salvaged: r.salvaged, reason: r.reply.reason,
          usage: r.reply.usage, provider: target.provider, model: target.model, role: target.role,
          degraded: primaryErr !== null, budgetBackup, primaryError: primaryErr ? primaryErr.message : null, cost: spent.cost,
        };
      } catch (err) {
        const e = asLlmError(err, target.provider, target.role);
        const next = chain[i + 1];
        if (target.role === 'primary' && e.outage && next) {
          primaryErr = e;
          status.failover(e);
          log?.warn({ event: 'llm.failover', provider: e.provider, status: e.status, detail: e.message });
          continue;
        }
        if (primaryErr && e !== primaryErr) e.primary = primaryErr;
        status.failed(e);
        throw e;
      }
    }
    // the deadline was spent by the primary; its error is the answer
    const e = /** @type {LlmError} */ (primaryErr);
    status.failed(e);
    throw e;
  }

  return {
    complete,
    status,
    plan,
    /** True when some provider can answer. */
    get available() { return !plan.error; },
  };
}
