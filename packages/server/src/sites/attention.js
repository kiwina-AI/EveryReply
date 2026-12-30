// The Overview's attention rows, their
// dismissal keys and the dismissal rules. Pure: every input is gathered by
// overview.js. Words come only from the string table.
import { t, tn } from '../../../core/src/strings.js';
import { addressRow } from '../config/server-address.js';
import { normQuestion, declaredUnanswered, turnTime } from './conversations.js';
import { cutText } from '../../../core/src/cut.js';
import { providerGaps } from '../../../core/src/provider-gaps.js';

const K = 'api.overview.attention.';
export const UNANSWERED_MAX = 5;
export const KEY_TEXT_MAX = 300;
export const DISMISSED_MAX = 200;

/** @param {string} s */
const norm = (s) => cutText(normQuestion(s), KEY_TEXT_MAX);

/** The dismissal key of a row. @param {any} r */
export function keyOf(r) {
  if (r.kind === 'capped') return `capped:${r.count}`;
  if (r.kind === 'unanswered') return `unanswered:${norm(r.title)}`;
  if (r.kind === 'address') return addressRow(r.subject ?? null).key ?? 'address:';
  return `${r.kind}:${norm(`${r.title} | ${r.detail}`)}`;
}

/** @param {string} kind @param {string} title @param {string} detail @param {string} level @param {string} action @param {object} [extra] */
function row(kind, title, detail, level, action, extra = {}) {
  const r = { kind, title, detail, level, action, ...extra };
  return { ...r, key: keyOf(r) };
}

const GAP_KEYS = { provider: 'gap.provider', base_url: 'gap.base-url', account: 'gap.cf-account' };

/** @param {string} g */
function gapName(g) {
  if (GAP_KEYS[g]) return t(K + 'llmconfig.' + GAP_KEYS[g]);
  return g === 'model' ? 'LLM_MODEL' : g.toUpperCase();
}

/**
 * @param {{site:any, weekTurns:any[], totalTurns:number, overrides:any[], readable:number, limit:number,
 *   plan:{backup:any, diagnosis:{primary:string[]}}, spent:{window:'day'|'month', backup:boolean}|null,
 *   turnstile:any|null, origin:string|null, covered:(q:string) => boolean}} s
 */
export function attentionRows(s) {
  const out = [];
  const isDemo = Boolean(s.site.expires_at);
  if (!s.site.enabled) out.push(row('off', t(K + 'off.title'), t(K + 'off.detail'), 'bad', t(K + 'off.action')));
  if (s.spent) {
    const until = t(K + (s.spent.window === 'month' ? 'spent.until-month' : 'spent.until-day'));
    out.push(s.spent.backup
      ? row('spent', t(K + 'spent.title'), t(K + 'spent.detail-backup', { until }), 'hold', t(K + 'spent.action'))
      : row('spent', t(K + 'spent.title'), t(K + 'spent.detail-curated', { until }), 'bad', t(K + 'spent.action')));
  }
  const ts = s.turnstile;
  if (ts && !isDemo) {
    if (!ts.armed) {
      const detail = t(K + (ts.enabled ? 'turnstile-off.detail-key-missing' : 'turnstile-off.detail-off'));
      out.push(row('turnstile', t(K + 'turnstile-off.title'), detail, 'warn', t(K + 'turnstile-off.action')));
    } else if (ts.muted) {
      // the operator muted this fault reason: no row
    } else if (ts.blocking) {
      out.push(row('turnstile', t(K + 'turnstile-blocking.title'), t(K + 'turnstile-blocking.detail'), 'bad', t(K + 'turnstile.action')));
    } else if (!ts.proved_at) {
      out.push(row('turnstile', t(K + 'turnstile-unproved.title'), t(K + 'turnstile-unproved.detail'), 'hold', t(K + 'turnstile.action')));
    }
  }
  const curatedQs = new Set(s.overrides.map((o) => normQuestion(o.question)));
  const seen = new Set();
  const newest = s.weekTurns.slice().sort((a, b) => turnTime(b) - turnTime(a));
  for (const tr of newest) {
    if (seen.size >= UNANSWERED_MAX) break;
    if (!declaredUnanswered(tr) || s.covered(tr.question)) continue;
    const q = normQuestion(tr.question);
    if (!q || seen.has(q) || curatedQs.has(q)) continue;
    seen.add(q);
    const detail = t(K + (tr.closed ? 'unanswered.detail-closed' : 'unanswered.detail'));
    out.push(row('unanswered', String(tr.question).trim(), detail, 'warn', t(K + 'unanswered.action'), { at: tr.created_at }));
  }
  if (s.totalTurns === 0) out.push(row('install', t(K + 'install.title'), t(K + 'install.detail'), 'warn', t(K + 'install.action')));
  if (s.readable > s.limit) {
    const count = s.readable - s.limit;
    out.push(row('capped', tn(K + 'capped.title', count), t(K + 'capped.detail', { count, total: s.readable }), 'warn', t(K + 'capped.action'), { count }));
  }
  const suggested = s.overrides.filter((o) => o.origin === 'suggested').length;
  if (suggested > 0) out.push(row('suggested', tn(K + 'suggested.title', suggested), t(K + 'suggested.detail'), 'info', t(K + 'suggested.action')));
  return placeProviderRows(out, s);
}

/** nokey first; llmconfig first (bad) or appended (warn); nobackup and address. */
function placeProviderRows(rows, s) {
  const gaps = s.plan.diagnosis.primary;
  const keyMissing = gaps.includes('key');
  const backup = Boolean(s.plan.backup);
  const front = [];
  const other = gaps.filter((g) => g !== 'key');
  const kinds = providerGaps({ keyMissing, configGaps: other.length > 0, backup });
  if (kinds.includes('nokey')) front.push(row('nokey', t(K + 'nokey.title'), t(K + 'nokey.detail'), 'bad', t(K + 'llm.action')));
  if (kinds.includes('llmconfig')) {
    const detail = t(K + 'llmconfig.detail', { gaps: other.map(gapName).join(', ') });
    const r = row('llmconfig', t(K + 'llmconfig.title'), detail, backup ? 'warn' : 'bad', t(K + 'llm.action'));
    if (backup) rows.push(r); else front.push(r);
  }
  if (kinds.includes('nobackup')) rows.push(row('nobackup', t(K + 'nobackup.title'), t(K + 'nobackup.detail'), 'warn', t(K + 'nobackup.action')));
  const a = addressRow(s.origin);
  const all = [...front, ...rows];
  if (a.level === 'bad') {
    all.unshift(row('address', t(K + 'address-missing.title'), t(K + 'address-missing.detail'), 'bad', t(K + 'address.action'), { subject: '' }));
  } else if (a.level === 'warn') {
    all.push(row('address', t(K + 'address-warn.title'), t(K + 'address-warn.detail'), 'warn', t(K + 'address.action'), { subject: s.origin }));
  }
  return all;
}

/**
 * Split rows into shown and dismissed. A capped dismissal covers the row while
 * its count is at most the dismissed count.
 * @param {any[]} rows @param {string[]} dismissed @param {string|null} addressDismissed
 */
export function splitDismissed(rows, dismissed, addressDismissed) {
  const set = new Set(dismissed);
  const capped = dismissed.filter((k) => /^capped:\d+$/.test(k)).map((k) => Number(k.slice(7)));
  const isDismissed = (r) => (r.kind === 'address' ? r.key === addressDismissed
    : r.kind === 'capped' ? capped.some((n) => r.count <= n) : set.has(r.key));
  return { attention: rows.filter((r) => !isDismissed(r)), dismissed: rows.filter(isDismissed) };
}

/**
 * The stored keys still naming a live situation.
 * @param {string[]} dismissed @param {any[]} rows the live rows, dismissed or not
 */
export function liveDismissals(dismissed, rows) {
  const live = new Set(rows.map((r) => r.key));
  const cappedNow = rows.find((r) => r.kind === 'capped')?.count ?? null;
  return dismissed.filter((k) => {
    if (/^capped:\d+$/.test(k)) return cappedNow !== null && cappedNow <= Number(k.slice(7));
    return live.has(k);
  });
}
