// GET /api/tenants/:id/overview assembled in one read: figures, spending, the
// price the cost tile uses and the attention rows.
import { searchLimitOf } from '../../../core/src/excludes.js';
import { periodOf } from '../../../core/src/spend-store.js';
import { backupWhenSpent } from '../../../core/src/spend-limit.js';
import { servicesOf } from '../services/index.js';
import { globalCeiling } from '../services/limits.js';
import { turnstileView } from '../services/turnstile-state.js';
import { attentionRows, splitDismissed } from './attention.js';
import { coveredBy, isUnanswered, conversationIdOf, turnTime, CHATS_READ, WEEK_MS, WEEK_READ } from './conversations.js';
import { countReadable } from './learn.js';

/** Turns of the newest 500 together with every turn of the last week (up to 5000). */
async function turnsOf(store, id, nowMs) {
  const newest = await store.listConversations(id, { limit: CHATS_READ });
  const week = await store.listConversations(id, { since: new Date(nowMs - WEEK_MS).toISOString(), limit: WEEK_READ });
  const byId = new Map();
  for (const tr of [...newest, ...week]) byId.set(tr.id, tr);
  return { newest, all: [...byId.values()] };
}

/** @param {any[]} turns @param {(q:string)=>boolean} covered @param {number} nowMs */
export function chatFigures(turns, covered, nowMs) {
  const since = nowMs - WEEK_MS;
  const first = new Map();
  for (const tr of turns) {
    const id = conversationIdOf(tr);
    const at = turnTime(tr);
    if (!first.has(id) || at < first.get(id)) first.set(id, at);
  }
  const weekTurns = turns.filter((tr) => turnTime(tr) >= since);
  const unanswered = weekTurns.filter((tr) => isUnanswered(tr, covered)).length;
  const answered = weekTurns.length - unanswered;
  return {
    week: [...first.values()].filter((at) => at >= since).length,
    answered, unanswered, weekTurns,
    answered_pct: weekTurns.length ? Math.round((answered / weekTurns.length) * 100) : null,
  };
}

/** Average tokens per turn x 1000 over turns that recorded input tokens. @param {any[]} newest */
export function costFigures(newest) {
  const measured = newest.filter((tr) => Number(tr?.trace?.tokens?.in) > 0);
  if (!measured.length) return null;
  const sum = (k) => measured.reduce((a, tr) => a + (Number(tr.trace.tokens[k]) || 0), 0);
  return {
    measured_on: measured.length,
    in_per_1000: Math.round((sum('in') / measured.length) * 1000),
    out_per_1000: Math.round((sum('out') / measured.length) * 1000),
  };
}

/** The ceiling and spending; used and limit null without a ceiling. */
async function spendOf(sv, nowMs) {
  const g = await globalCeiling(sv);
  const window = g?.window ?? 'day';
  const period = periodOf(window, nowMs);
  if (!g) return { used: null, limit: null, currency: 'USD', window, source: null, period };
  const u = await sv.spendStore.usageGet('global', period);
  return { used: u?.cost ?? 0, limit: g.amount, currency: g.currency ?? 'USD', window, source: g.source, period };
}

/** The price per million tokens: the operator's, else the published one, else none. */
async function priceOf(sv) {
  const op = await sv.prices.operator();
  if (op) return { in: op.in, out: op.out, currency: op.currency, source: 'account' };
  const p = sv.llm.plan.primary;
  const pub = p ? await sv.prices.published(p.provider, p.model, { wait: false }) : null;
  if (pub) return { in: pub.in, out: pub.out, currency: pub.currency ?? 'USD', source: 'published' };
  return { in: null, out: null, currency: 'USD', source: 'none' };
}

/**
 * Everything the attention rows need, for one site.
 * @param {any} ctx @param {any} site
 */
export async function attentionInput(ctx, site) {
  const { store, config } = ctx;
  const sv = servicesOf(ctx);
  const nowMs = sv.now();
  const [turns, overrides, total, spend] = [await turnsOf(store, site.id, nowMs), await store.listOverrides(site.id),
    await store.countConversations(site.id), await spendOf(sv, nowMs)];
  const covered = coveredBy(overrides);
  const spent = spend.limit !== null && spend.used >= spend.limit
    ? { window: spend.window, backup: Boolean(sv.llm.plan.backup) && backupWhenSpent(await sv.spendStore.settingGet('spend_backup_when_spent')) }
    : null;
  await sv.publicUrl.view();
  const settings = await store.getSettings();
  return {
    nowMs, turns, overrides, total, spend, covered, settings,
    rows: attentionRows({
      site, weekTurns: chatFigures(turns.all, covered, nowMs).weekTurns, totalTurns: total, overrides,
      readable: countReadable(site.site_index, site.excludes), limit: searchLimitOf(site.search_limit, config),
      plan: sv.llm.plan, spent, turnstile: await turnstileView(store, sv.breaker, nowMs), origin: sv.publicUrl.origin(), covered,
    }),
  };
}

/** The Overview body. @param {any} ctx @param {any} site */
export async function overviewOf(ctx, site) {
  const sv = servicesOf(ctx);
  const a = await attentionInput(ctx, site);
  const chats = chatFigures(a.turns.all, a.covered, a.nowMs);
  const index = Array.isArray(site.site_index) ? site.site_index : [];
  const read = countReadable(index, site.excludes);
  const split = splitDismissed(a.rows, site.dismissed ?? [], a.settings.public_url_dismissed ?? null);
  return {
    site: { id: site.id, name: site.name, url: site.site_url, enabled: site.enabled },
    pages: { read, total: index.length, ignored: index.length - read },
    indexed_at: site.indexed_at,
    chats: { week: chats.week, answered: chats.answered, unanswered: chats.unanswered, total: a.turns.newest.length },
    answered_pct: chats.answered_pct,
    curated: {
      total: a.overrides.length,
      suggested: a.overrides.filter((o) => o.origin === 'suggested').length,
      in_menu: a.overrides.filter((o) => o.in_menu).length,
    },
    cost: costFigures(a.turns.newest),
    spend: a.spend,
    price: await priceOf(sv),
    attention: split.attention,
    dismissed: split.dismissed,
  };
}
