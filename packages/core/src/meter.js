// The meter. check() runs before every model call and decides primary,
// backup-on-spent-budget, or refusal; charge(provider, model, usage) records the
// call priced by the model that answered on every applicable limit key. An
// unpriced call under the soft default is charged at the assumed price.
import { resolveGlobal, backupWhenSpent } from './spend-limit.js';
import { periodOf } from './spend-store.js';
import { parseIp, inCidr } from './ip.js';
import { effectiveLimits, trySpendCeiling } from './try/limits.js';

/**
 * @typedef {{tenantId?:string|null, demo?:boolean}} SpendScope
 * @typedef {import('./spend-limit.js').Limit} Limit
 * @typedef {import('./prices.js').Price} Price
 * @typedef {{mode:'primary'|'budget_backup'|'refuse', reason?:string, limits:Limit[],
 *   price:Price|null, assumed:boolean, unmetered:boolean}} Decision
 * @typedef {ReturnType<typeof createMeter>} Meter
 */

/** The operator's own network; an IPv4 written inside IPv6 is judged as IPv4. */
const OWN_NETWORK = { 4: ['127.0.0.0/8', '10.0.0.0/8', '192.168.0.0/16', '172.16.0.0/12'], 6: ['::1/128'] };

/** True when a provider's base URL is on the operator's own network. */
export function onOwnNetwork(baseUrl) {
  let host;
  try { host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, '').toLowerCase(); } catch {
    return false; // no parsable base URL; not known to be local
  }
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  const ip = parseIp(host);
  if (!ip) return false;
  return OWN_NETWORK[ip.v].some((c) => inCidr(ip, c));
}

/** @param {{input:number, output:number}|null} usage @param {Price} price */
export function costOf(usage, price) {
  const i = usage?.input ?? 0, o = usage?.output ?? 0;
  return (i * price.in + o * price.out) / 1_000_000;
}

/**
 * @param {{store:import('./spend-store.js').SpendStore, prices:ReturnType<import('./prices.js').createPrices>,
 *   config:Readonly<Record<string, any>>, now?:() => number, log?:{warn:Function}|null, tryInstalled?:() => boolean}} deps
 *   tryInstalled: whether this host has the Try feature; without it the demonstrations' ceiling is zero
 */
export function createMeter(deps) {
  const { store, prices, config } = deps;
  const now = deps.now ?? (() => Date.now());
  const log = deps.log ?? null;
  const tryInstalled = deps.tryInstalled ?? (() => false);

  /** Demonstration ceiling: zero, never absent, when the feature is off or not installed. */
  async function tryLimit() {
    const stored = await store.settingGet('try_spend_limit');
    const c = trySpendCeiling(effectiveLimits(config, stored == null ? {} : { try_spend_limit: String(stored) }));
    return { ...c, amount: tryInstalled() ? c.amount : 0, soft: false, source: /** @type {'try'} */ ('try') };
  }

  /** Every limit applying to a call in this scope. @param {SpendScope} scope @returns {Promise<Limit[]>} */
  async function limitsFor(scope) {
    const op = await prices.operator();
    const g = resolveGlobal(await store.quotaGet('global'), config, op?.currency ?? null);
    const out = g ? [g] : [];
    if (scope?.tenantId) {
      const q = await store.quotaGet(`tenant:${scope.tenantId}`);
      if (q && Number.isFinite(q.amount)) out.push({ key: `tenant:${scope.tenantId}`, amount: q.amount, window: q.window === 'month' ? 'month' : 'day', currency: q.currency, soft: false, source: 'tenant' });
    }
    if (scope?.demo) out.push(await tryLimit());
    return out;
  }

  /** @param {import('./llm-config.js').Target} target @param {boolean} wait */
  async function priceOf(target, wait) {
    if (target.role === 'primary') {
      const op = await prices.operator();
      if (op) return op;
    }
    return prices.published(target.provider, target.model, { wait });
  }

  /**
   * @param {SpendScope} scope @param {import('./llm-config.js').LlmPlan} plan
   * @returns {Promise<Decision>}
   */
  async function check(scope, plan) {
    const first = plan.primary ?? plan.backup;
    const limits = await limitsFor(scope);
    const base = { limits, price: null, assumed: false, unmetered: false };
    const t = now();
    for (const l of limits) {
      const row = await store.usageGet(l.key, periodOf(l.window, t));
      if ((row?.cost ?? 0) >= l.amount) {
        if (plan.primary && plan.backup && backupWhenSpent(await store.settingGet('spend_backup_when_spent'))) {
          return { ...base, mode: 'budget_backup' };
        }
        return { ...base, mode: 'refuse', reason: 'limit' };
      }
    }
    if (limits.length === 0 || !first) return { ...base, mode: 'primary' };
    let price = await priceOf(first, true);
    let assumed = false, unmetered = false;
    if (!price) {
      // A model on the operator's own network costs nothing: unmetered under every ceiling.
      if (onOwnNetwork(first.baseUrl)) {
        unmetered = true;
        log?.warn({ event: 'meter.unmetered.own-network', provider: first.provider, model: first.model });
      } else if (limits.some((l) => !l.soft) && await prices.list({ wait: false })) {
        // The list was read and does not price this model: a chosen ceiling cannot be honoured.
        return { ...base, mode: 'refuse', reason: 'no_price' };
      } else {
        // The soft default, or a price list that has never been read: count at the assumed price.
        price = await prices.assumed(first.provider, first.model);
        assumed = true;
      }
    }
    if (price && limits.some((l) => !l.soft && l.currency !== price.currency)) {
      return { ...base, mode: 'refuse', reason: 'currency' };
    }
    return { limits, price, assumed, unmetered, mode: 'primary' };
  }

  /**
   * Record one paid call. The answering model's price applies (the operator's
   * rate only to the primary), else the primary's price; a backup answering a
   * spent budget is recorded at cost 0 with its tokens.
   * @param {string} provider @param {string} model
   * @param {{input:number, output:number}|null} usage
   * @param {{scope:SpendScope, role:'primary'|'backup', budgetBackup?:boolean,
   *   decision?:Decision|null, baseUrl?:string}} ctx
   * @returns {Promise<{cost:number|null, recorded:boolean}>}
   */
  async function charge(provider, model, usage, ctx) {
    const limits = ctx.decision?.limits ?? await limitsFor(ctx.scope);
    if (limits.length === 0) return { cost: null, recorded: false };
    let cost = 0;
    if (!ctx.budgetBackup) {
      // No money conversion: a price in another currency than any ceiling, the soft default included, is
      // never added to it, whichever source gave it; the next source is tried.
      const inCurrency = (/** @type {Price|null} */ p) => (p && limits.every((l) => l.currency === p.currency) ? p : null);
      let price = inCurrency(await priceOf({ provider, model, role: ctx.role, key: null, baseUrl: ctx.baseUrl ?? '', account: null }, true));
      if (!price) price = inCurrency(ctx.decision?.price ?? null);
      // Unmetered is a property of the model that answered: a backup elsewhere is counted at the assumed price.
      if (!price && !onOwnNetwork(ctx.baseUrl ?? '')) price = inCurrency(await prices.assumed(provider, model));
      cost = price ? costOf(usage, price) : 0;
    }
    const t = now();
    const delta = { cost, in: usage?.input ?? 0, out: usage?.output ?? 0, calls: 1 };
    for (const l of limits) await store.usageAdd(l.key, periodOf(l.window, t), delta);
    return { cost, recorded: true };
  }

  return { check, charge, limitsFor };
}
