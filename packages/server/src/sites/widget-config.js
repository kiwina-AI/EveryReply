// What /widget.js serves for a site:
// the outcome and the configuration object. Demonstration sites are unknown
// unless the Try feature is installed (fail closed) and not expired
// (answers/visitor.js siteForVisitor, shared with the visitor routes).
import { widgetConfig, TENANT_RE } from '../../../widget/src/index.js';
import { siteForVisitor } from '../answers/visitor.js';
import { isOpenNow, closedMessage } from '../../../core/src/hours.js';
import { isArmed } from '../../../core/src/turnstile.js';
import { demoNotice } from '../../../core/src/try/ask.js';
import { hexColour, onAccent, accentText, GLYPH_MARKUP, glyphOf } from './appearance.js';
import { normQuestion } from './conversations.js';
import { SECRET_NAME } from '../services/turnstile-state.js';

export const PA_MAX = 1000;

/** The opening menu: curated questions marked for it, in list order, de-duplicated. */
export function menuOf(overrides, size) {
  const seen = new Set();
  const out = [];
  for (const o of overrides) {
    if (out.length >= size) break;
    if (!o.in_menu) continue;
    const k = normQuestion(o.question);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(o.question);
  }
  return out;
}

/** First value of a query parameter as text. @param {unknown} v */
export function queryText(v) {
  if (typeof v === 'string') return v;
  return Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '';
}

/**
 * The outcome and configuration for GET /widget.js.
 * @param {any} ctx @param {Record<string, unknown>} query @param {number} nowMs
 * @returns {Promise<{outcome:'unknown'|'bad-key'|'off'|'ok', config?:object}>}
 */
export async function widgetFor(ctx, query, nowMs) {
  const tenant = queryText(query.tenant);
  if (!TENANT_RE.test(tenant)) return { outcome: 'unknown' };
  const site = await siteForVisitor(ctx, tenant.toLowerCase(), nowMs);
  if (!site) return { outcome: 'unknown' };
  const demo = Boolean(site.expires_at);
  const key = queryText(query.key);
  if (demo && !(await ctx.tryFeature?.verifyKey?.(site.id, key))) return { outcome: 'bad-key' };
  if (!site.enabled) return { outcome: 'off' };
  const pa = queryText(query.pa).slice(0, PA_MAX);
  const paValid = pa !== '' && Boolean(await ctx.previewTickets?.verifyAsk?.(site.id, pa));
  const closed = !isOpenNow(site.hours, nowMs);
  const accent = hexColour(site.accent_color);
  const on = accent ? onAccent(accent) : null;
  const fields = {
    tenant: site.id,
    name: site.name ?? '',
    title: site.bot_title ?? '',
    greeting: site.greeting ?? '',
    closed,
    closed_message: closed ? closedMessage(site.hours) : '',
    accent: accent && on ? accent : '',
    onaccent: accent && on ? on : '',
    accenttext: accent && on ? accentText(accent) : '',
    position: site.widget_position === 'left' || site.widget_position === 'right' ? site.widget_position : '',
    icon: GLYPH_MARKUP[glyphOf(site.bubble_icon)],
    bubble_image: site.bubble_image ? `/api/tenants/${site.id}/bubble.png` : '',
    menu: menuOf(await ctx.store.listOverrides(site.id), ctx.config.MENU_SIZE),
    turnstile_sitekey: demo ? '' : await siteKey(ctx),
    preview_ask: paValid ? pa : '',
    ...(demo ? { try_key: key, notice: demoNotice(site.name ?? '') } : {}),
  };
  return { outcome: 'ok', config: widgetConfig(fields) };
}

/** The Turnstile site key when verification is switched on with both keys. */
async function siteKey(ctx) {
  const s = await ctx.store.getSettings();
  const k = s.turnstile_site_key ?? '';
  return isArmed(s.turnstile_enabled, k, Boolean(await ctx.store.getSecret(SECRET_NAME))) ? k : '';
}
