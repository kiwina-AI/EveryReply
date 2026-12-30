// The Try statistics from one event source: every view, website entered
// and question passes through recordTryEvent, which moves the daily counters
// and writes the log row together. The report, the reset and the hourly
// housekeeping read and prune the same rows. No visitor address is recorded.
import { dayPeriod } from '../spend-store.js';
import { money, DAY_MS } from '../store-rules.js';
import { LOG_DAYS, ADDRESS_KEEP_DAYS, HOST_LOG_MAX, QUESTION_LOG_MAX, NEAR_LIMIT_SHARE, reportedLimits } from './limits.js';
import { cutText } from '../cut.js';

export const STAT_KEYS = Object.freeze({
  views: 'stats:try:views', entered: 'stats:try:entered', built: 'stats:try:built',
  asked: 'stats:try:asked', answered: 'stats:try:answered',
});
export const FIGURES = Object.freeze(['views', 'entered', 'built', 'asked', 'answered', 'spent']);

/**
 * @typedef {{kind:'view'}
 *   | {kind:'build', host:string, code:string, tenantId?:string|null}
 *   | {kind:'question', tenantId:string, host:string, question:string, answer:string|null,
 *      code:string|null, cost:number|null, answered:boolean}} TryEvent
 */

/** @param {any} store @param {TryEvent} ev @param {number} nowMs */
export async function recordTryEvent(store, ev, nowMs) {
  // Statistics are bookkeeping: a store fault never fails the build, the refusal or the answer they describe.
  try { await recordNow(store, ev, nowMs); } catch { /* statistics are best-effort; the event's own outcome stands */ }
}

/** @param {any} store @param {any} ev @param {number} nowMs */
async function recordNow(store, ev, nowMs) {
  const day = dayPeriod(nowMs);
  const bump = (name) => store.addUsage(STAT_KEYS[name], day, {});
  if (ev.kind === 'view') {
    await bump('views');
    await store.addTryLog({ kind: 'view' });
  } else if (ev.kind === 'build') {
    await bump('entered');
    if (ev.code === 'built') await bump('built');
    await store.addTryLog({ kind: 'build', tenant_id: ev.tenantId ?? null, host: cutText(String(ev.host), HOST_LOG_MAX), code: ev.code });
  } else {
    await bump('asked');
    if (ev.answered) await bump('answered');
    const cost = typeof ev.cost === 'number' && ev.cost > 0 ? ev.cost : null;
    await store.addTryLog({ kind: 'question', tenant_id: ev.tenantId, host: cutText(String(ev.host ?? ''), HOST_LOG_MAX),
      question: cutText(String(ev.question), QUESTION_LOG_MAX), answer: ev.answer ?? null, code: ev.code ?? null, cost });
  }
}

/**
 * The statistics event of an answered question: `not_found` when an answer was
 * given without being found on the website, the result's own code otherwise.
 * @param {any} site @param {string} question @param {{answer?:string, code?:string|null, found?:boolean, trace?:any}} result
 * @returns {TryEvent}
 */
export function answeredEvent(site, question, result) {
  const answer = typeof result.answer === 'string' && result.answer !== '' ? result.answer : null;
  const code = result.code ?? (answer !== null && result.found === false ? 'not_found' : null);
  const cost = Number(result.trace?.cost);
  return { kind: 'question', tenantId: site.id, host: site.name, question, answer, code,
    cost: Number.isFinite(cost) ? cost : null, answered: answer !== null && code === null && result.found !== false };
}

/** A refused or failed question. @param {any} site @param {string} question @param {string} code @returns {TryEvent} */
export function refusedEvent(site, question, code) {
  return { kind: 'question', tenantId: site.id, host: site.name, question, answer: null, code, cost: null, answered: false };
}

/** The UTC days of the window ending today, newest first. @param {number} nowMs @param {number} n */
function lastDays(nowMs, n) {
  return Array.from({ length: n }, (_, i) => dayPeriod(nowMs - i * DAY_MS));
}

/**
 * The statistics report. Tiles are sums of the per-day counters the daily
 * breakdown lists (one source for both); demonstrations come from the log.
 * @param {any} store @param {import('./limits.js').Limits} limits @param {number} nowMs
 * @param {'full'|'read'|null} access null leaves `access` out
 */
export async function statsReport(store, limits, nowMs, access) {
  /** @type {Map<string, Record<string, number>>} */
  const byDay = new Map();
  const totals = Object.fromEntries(FIGURES.map((f) => [f, 0]));
  const add = (day, figure, value) => {
    totals[figure] = money(totals[figure] + value);
    if (!byDay.has(day)) byDay.set(day, {});
    const d = byDay.get(day);
    d[figure] = money((d[figure] ?? 0) + value);
  };
  for (const [figure, key] of Object.entries(STAT_KEYS)) {
    for (const row of await store.listUsage(key)) add(row.period, figure, row.calls);
  }
  for (const row of await store.listUsage('try:spend')) add(row.period, 'spent', row.cost);
  const month = lastDays(nowMs, LOG_DAYS);
  const sumOver = (days) => Object.fromEntries(FIGURES.map((f) => [f, money(days.reduce((s, d) => s + (byDay.get(d)?.[f] ?? 0), 0))]));
  const daily = month.filter((d) => byDay.has(d)).map((d) => ({ day: d, ...byDay.get(d) }));
  const today = month[0];
  const spentToday = byDay.get(today)?.spent ?? 0;
  const report = {
    totals,
    periods: { day: sumOver(month.slice(0, 1)), week: sumOver(month.slice(0, 7)), month: sumOver(month) },
    daily,
    demos: demosOf(await store.listTryLog(new Date(nowMs - LOG_DAYS * DAY_MS))),
    log_days: LOG_DAYS,
    ceiling: { limit: limits.spend_limit, currency: limits.currency, spent_today: spentToday,
      near_limit: limits.spend_limit > 0 && spentToday >= NEAR_LIMIT_SHARE * limits.spend_limit },
    limits: reportedLimits(limits),
  };
  return access ? { ...report, access } : report;
}

/** One entry per website entered, its questions attached by site id, newest first. @param {any[]} rows */
export function demosOf(rows) {
  const out = [];
  const bySite = new Map();
  for (const r of rows) {
    if (r.kind === 'build') {
      const entry = { at: r.created_at, host: r.host ?? '', outcome: r.code ?? '', questions: [] };
      out.push(entry);
      if (r.tenant_id) bySite.set(r.tenant_id, entry);
    } else if (r.kind === 'question') {
      let entry = r.tenant_id ? bySite.get(r.tenant_id) : null;
      if (!entry) {
        entry = { at: r.created_at, host: r.host ?? '', outcome: 'built', questions: [] };
        out.push(entry);
        if (r.tenant_id) bySite.set(r.tenant_id, entry);
      }
      entry.questions.push({ at: r.created_at, question: r.question ?? '', answer: r.answer ?? null, code: r.code ?? null });
    }
  }
  return out.map((e, i) => ({ e, i })).sort((a, b) => (a.e.at < b.e.at ? 1 : a.e.at > b.e.at ? -1 : b.i - a.i)).map((x) => x.e);
}

/**
 * Reset: every statistics counter and the whole log go; earlier days of the
 * two counters the limits are enforced on go, today's stay.
 * @param {any} store @param {number} nowMs
 */
export async function resetStats(store, nowMs) {
  for (const key of Object.values(STAT_KEYS)) await store.deleteUsageKey(key);
  await store.pruneTryLog(new Date(nowMs + DAY_MS));
  const today = dayPeriod(nowMs);
  await store.pruneUsage('try:spend', today);
  await store.pruneUsage('try:builds', today);
}

/**
 * Hourly housekeeping: log rows older than 30 days, per-address counters more
 * than 7 days old. Daily totals are kept.
 * @param {any} store @param {number} nowMs
 */
export async function tryHousekeeping(store, nowMs) {
  const log = await store.pruneTryLog(new Date(nowMs - LOG_DAYS * DAY_MS));
  const addresses = await store.pruneUsage('try:addr:', dayPeriod(nowMs - ADDRESS_KEEP_DAYS * DAY_MS));
  return { log, addresses };
}
