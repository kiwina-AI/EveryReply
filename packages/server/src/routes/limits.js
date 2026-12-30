// The Limits screen (/api/limits) and the spending quota of one key
// (/api/quotas/:key). Reads take a session or either key scope; writes take a
// signed-in person only.
import { withoutKeys } from '../../../core/src/text.js';
import { t } from '../../../core/src/strings.js';
import { OPERATOR_CURRENCIES } from '../../../core/src/prices.js';
import { servicesOf } from '../services/index.js';
import { bodyObject } from '../services/request-shape.js';
import { limitsView, validateLimits, writeCeiling, globalCeiling, usageView, currencyOf, MAX_AMOUNT } from '../services/limits.js';
import { backupState } from '../services/llm-view.js';
import { createSiteLocks } from '../sites/site-write.js';

const { withSiteLock: inTurn } = createSiteLocks();

export const QUOTA_KEY = /^[a-z]{1,20}(?::[A-Za-z0-9._-]{1,100})?$/;
const LIMITS_ADMIN = { key: 'api.error.limits.change-admin-only' };

/** A quota body: amount required; null deletes; else 0 to 1,000,000,000, window and currency checked. */
function readQuota(b) {
  // Only an explicit null deletes a limit: a body without an amount is not a request to remove one.
  if (!Object.prototype.hasOwnProperty.call(b, 'amount')) return { ok: false, error: t('api.error.quotas.amount') };
  if (b.amount === null) return { ok: true, quota: null };
  const a = b.amount;
  if (typeof a !== 'number' || !Number.isFinite(a) || a < 0 || a > MAX_AMOUNT) return { ok: false, error: t('api.error.quotas.amount') };
  const w = b.window === undefined || b.window === null ? 'day' : b.window;
  if (w !== 'day' && w !== 'month') return { ok: false, error: t('api.error.quotas.window') };
  const currency = currencyOf(b.currency);
  if (!currency) return { ok: false, error: t('api.error.limits.currency', { currencies: OPERATOR_CURRENCIES.join(', ') }) };
  return { ok: true, quota: { amount: a, window: w, currency } };
}

export function routes(ctx) {
  const store = ctx.store;
  return [
    {
      method: 'GET', url: '/api/limits', access: 'auth',
      handler: async () => limitsView(servicesOf(ctx)),
    },
    {
      method: 'PUT', url: '/api/limits', access: 'auth', adminOnly: LIMITS_ADMIN,
      handler: async (req, reply) => {
        const sv = servicesOf(ctx);
        const v = validateLimits(bodyObject(req), backupState(sv.llm.plan, sv.env).complete);
        if (!v.ok) return reply.code(400).send({ error: v.error, field: v.field });
        const by = req.erCaller.email;
        /** @type {Record<string, string|null>} */
        const patch = {};
        if (v.cap !== undefined) patch.visitor_questions_per_day = v.cap === null ? null : String(v.cap);
        if (v.backup !== undefined) patch.spend_backup_when_spent = v.backup ? 'true' : 'false';
        // All or none: the settings go first, and a ceiling that cannot be written puts them back.
        // One save at a time: what is put back is never another save's settings.
        await inTurn('limits', () => saveLimits(store, sv, v, patch, by, req.log));
        return limitsView(sv);
      },
    },
    {
      method: 'GET', url: '/api/quotas/:key', access: 'auth',
      handler: async (req, reply) => {
        const key = String(req.params.key);
        if (!QUOTA_KEY.test(key)) return reply.code(400).send({ error: t('api.error.quotas.bad-key') });
        const sv = servicesOf(ctx);
        let quota = null;
        if (key === 'global') {
          const g = await globalCeiling(sv);
          quota = g ? { amount: g.amount, window: g.window, currency: g.currency } : null;
        } else {
          const q = await sv.spendStore.quotaGet(key);
          quota = q ? { amount: q.amount, window: q.window, currency: q.currency } : null;
        }
        return { key, quota, usage: await usageView(sv.spendStore, key, quota?.window, sv.now()) };
      },
    },
    {
      method: 'PUT', url: '/api/quotas/:key', access: 'auth', adminOnly: LIMITS_ADMIN,
      handler: async (req, reply) => {
        const key = String(req.params.key);
        if (!QUOTA_KEY.test(key)) return reply.code(400).send({ error: t('api.error.quotas.bad-key') });
        const r = readQuota(bodyObject(req));
        if (!r.ok) return reply.code(400).send({ error: r.error });
        // The global ceiling has one writer, which keeps SPEND_LIMIT in the settings file in step.
        // The global ceiling has one domain whichever route writes it: more than zero, as the Limits screen saves it
        // (SPEND_LIMIT=0 in the settings file means no ceiling, the opposite of a zero ceiling).
        if (key === 'global' && r.quota && !(r.quota.amount > 0)) return reply.code(400).send({ error: t('api.error.limits.spend-invalid') });
        if (key === 'global') await writeCeiling(servicesOf(ctx), r.quota, req.log);
        else await servicesOf(ctx).spendStore.quotaSet(key, r.quota);
        req.log.warn({ by: req.erCaller.email, key: withoutKeys(key), quota: r.quota }, 'quota changed');
        return { key, quota: r.quota };
      },
    },
  ];
}

/**
 * One save of the limits, run in the limits' turn.
 * @param {any} store @param {any} sv @param {any} v @param {Record<string, string|null>} patch @param {string} by @param {any} log
 */
async function saveLimits(store, sv, v, patch, by, log) {
  const names = Object.keys(patch);
  if (names.length) {
    const settings = await store.getSettings();
    const before = Object.fromEntries(names.map((n) => [n, settings?.[n] ?? null]));
    await store.patchSettings(patch);
    if (v.spend !== undefined) {
      try { await writeCeiling(sv, v.spend, log); } catch (err) { await store.patchSettings(before); throw err; }
    }
    log.warn({ by, ...patch }, 'limits changed');
  } else if (v.spend !== undefined) {
    await writeCeiling(sv, v.spend, log);
  }
  if (v.spend !== undefined) log.warn({ by, spend: v.spend }, 'spending ceiling changed');
}
