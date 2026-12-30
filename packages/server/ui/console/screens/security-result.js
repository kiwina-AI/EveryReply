// Chat security readings in words: the failure a check reports, the state the
// status area shows, and the technical details line under a notice.
import { t } from '../lib/t.js';
import { faultCause } from '../../../core/src/turnstile-fault.js';

/** Today at 9:41 AM, Yesterday at 4:12 PM, else the console's date and time. */
export function whenText(ms, now = Date.now()) {
  if (!ms) return '';
  const d = new Date(ms);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const day = (x) => new Date(x).toDateString();
  if (day(ms) === day(now)) return t('console.chat-security.when.today', { time });
  if (day(ms) === day(now - 86400000)) return t('console.chat-security.when.yesterday', { time });
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

const joined = (parts) => parts.filter(Boolean).join(t('console.chat-security.status.details.separator'));

/**
 * The failure a check reported, as a notice: its title, the remedy, the technical
 * details and the key field it points at.
 * @param {{error?: string, refused?: string, code?: string, unanswered?: boolean, field?: string}} r
 * @param {{host: string}} o the console's own host
 */
export function failureOf(r, o) {
  const code = r.code || '';
  const cause = code ? faultCause(code) : '';
  const siteRefused = cause === '1101xx';
  if (r.unanswered) return { kind: 'server', title: t('console.chat-security.fail.server.title'), detail: t('console.chat-security.fail.retry') };
  if (r.refused === 'secret-key' && siteRefused) return { kind: 'both', field: 'both', title: t('console.chat-security.fail.both.title'), detail: t('console.chat-security.fail.both.detail') };
  if (r.refused === 'secret-key') return { kind: 'secret', field: 'secret', title: t('console.chat-security.fault.invalid-secret-key'), detail: t('console.chat-security.fail.secret.detail') };
  if (siteRefused) return { kind: 'site', field: 'site', title: t('console.chat-security.fault.invalid-site-key'), detail: t('console.chat-security.fail.site.detail'), details: t('console.chat-security.status.details.code', { code }) };
  if (code === '110200') return { kind: 'host', title: t('console.chat-security.fail.host.title'), detail: t('console.chat-security.fail.host.detail', { host: o.host }), details: joined([t('console.chat-security.fail.host.code', { code }), o.host]) };
  if (cause === 'timeout') return { kind: 'timeout', title: t('console.chat-security.fail.timeout.title'), detail: t('console.chat-security.fail.timeout.detail'), details: t('console.chat-security.fail.timeout.code') };
  if (r.error === t('api.turnstile.test.unreachable')) return { kind: 'offline', title: t('console.chat-security.fail.offline.title'), detail: t('console.chat-security.fail.retry') };
  if (r.field === 'site_key' || r.field === 'secret') return { kind: 'field', field: r.field === 'site_key' ? 'site' : 'secret', title: r.error || t('console.chat-security.fault.named.other'), detail: '' };
  if (code && code !== 'unavailable') return { kind: 'code', title: t('console.chat-security.fault.named.' + cause), detail: '', details: t('console.chat-security.status.details.code', { code }) };
  return { kind: 'other', title: r.error || t('console.chat-security.fault.named.other'), detail: '' };
}

/**
 * What the status area shows for a reading.
 * @returns {'off'|'pending'|'missing'|'outage'|'blocked'|'fault'|'healthy'}
 */
export function statusOf(d, u) {
  if (!d?.enabled && !u.activating) return 'off';
  if (u.activating) return 'pending';
  if (!d.site_key || !d.secret_set) return 'missing';
  if (d.degraded) return 'outage';
  const fault = d.fault && !d.muted && !u.cleared;
  if (fault && d.blocking) return 'blocked';
  if (fault) return 'fault';
  if (!d.proved_at) return 'pending';
  return 'healthy';
}

/** The remedy sentence and the technical details for a recorded fault. */
export function faultLines(fault) {
  const host = fault.host || '';
  const code = String(fault.code || '');
  const at = whenText(fault.at);
  if (code === 'unavailable') return { fix: host ? ['console.chat-security.status.fix.unavailable', host] : null, reason: host ? '' : t('console.chat-security.fault.named.other'), details: joined([t('console.chat-security.status.details.unavailable'), host, at]) };
  const fix = code === '110200' && host ? ['console.chat-security.status.fix.110200', host] : null;
  return { fix, reason: fix ? '' : t('console.chat-security.fault.named.' + faultCause(code)), details: joined([t('console.chat-security.status.details.code', { code }), host, at]) };
}
