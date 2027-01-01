// Top-bar and sidebar readouts, derived from the same state as the screens they
// link to; nothing here is computed from a separate request.
import { currentSite } from '../lib/store.js';
import { keyMissing } from '../lib/llm.js';
import { primaryFailing } from '../lib/llm-health.js';
import { providerGaps } from '../../../core/src/provider-gaps.js';
import { t } from '../lib/t.js';

/** Turnstile phase from GET /api/turnstile: on | pending | blocked | off. */
export function tsPhase(d) {
  if (!d || !d.enabled) return 'off';
  // A muted fault is not shown as blocking here, as the Overview and the Chat security screen do not show it.
  if (d.blocking && !d.muted) return 'blocked';
  if (!d.proved_at) return 'pending';
  return 'on';
}

/** Model chip: lamp class, model text and whether the No backup flag shows. */
export function modelChip(s) {
  const l = s.llm;
  if (!l) return null;
  const p = l.primary || {};
  const configured = !keyMissing(p) && !(p.missing || []).length;
  const dead = primaryFailing(l) !== null;
  // Red only when no question can be answered, by the rule the sidebar dot follows; amber while the backup answers for a primary that cannot.
  const cls = !l.answers_possible ? 'down' : !configured || dead ? 'warn' : '';
  const model = configured && p.model && p.model !== '(provider default)' ? t('console.shell.model-chip.model', { model: p.model })
    : t('console.shell.model-chip.not-configured');
  return { cls, model, noBackup: !l.fallback };
}

/**
 * The provider gap the sidebar marks: the first Overview row of a provider gap the operator
 * has not dismissed, by the rule the Overview's rows are made by, or null.
 */
export function providerGap(s) {
  const l = s.llm;
  if (!l) return null;
  const p = l.primary || {};
  const gaps = providerGaps({ keyMissing: keyMissing(p), configGaps: Boolean((p.missing || []).length || !p.model_set), backup: Boolean(l.fallback) });
  const dismissed = new Set((s.screens.site?.data?.dismissed || []).map((r) => r.kind));
  return gaps.find((g) => !dismissed.has(g)) ?? null;
}

/** Sidebar status dot per screen: '' (none), 'dot', 'dot bad' or 'dot hold'. */
export function navDot(s, screen) {
  if (screen === 'provider') {
    const l = s.llm;
    if (!l) return '';
    // Red reads the server's one fact; amber is a lesser gap while answers are possible.
    if (!l.answers_possible) return 'dot bad';
    return providerGap(s) ? 'dot' : '';
  }
  if (screen === 'security') {
    const ph = tsPhase(s.screens.security?.data);
    return ph === 'on' || !s.screens.security?.data ? '' : ph === 'blocked' ? 'dot bad' : ph === 'pending' ? 'dot hold' : 'dot';
  }
  if (screen === 'system') {
    const a = s.screens.system?.data?.public_url_alert;
    return a === 'bad' ? 'dot bad' : a === 'warn' ? 'dot' : '';
  }
  if (screen === 'pages') return (s.screens.pages?.data?.beyond || 0) > 0 && currentSite(s) ? 'dot' : '';
  return '';
}

/** Sidebar count per screen (hidden while 0). */
export function navCount(s, screen) {
  const site = currentSite(s);
  if (!site) return 0;
  if (screen === 'answers') return s.screens.answers?.data?.overrides?.length ?? site.overrides ?? 0;
  if (screen === 'chats') return s.screens.chats?.data?.sessions?.length ?? site.conversations ?? 0;
  return 0;
}

/** Initials from the email's local part. */
export function initials(email) {
  const local = String(email || '').split('@')[0];
  const parts = local.split(/[._-]/).filter(Boolean);
  // Initials are whole characters, never half of one.
  const first = (/** @type {string} */ w) => Array.from(w)[0] ?? '';
  if (parts.length >= 2) return (first(parts[0]) + first(parts[1])).toUpperCase();
  return local ? Array.from(local).slice(0, 2).join('').toUpperCase() : t('console.shell.topbar.avatar.initials-unknown');
}
