// Per-site settings: retention (purging at once, files unlinked), the
// switch, opening hours, greeting, name, title, appearance and the bubble
// picture (stored as base64 PNG, never listed; served 503 when off).
// Every write goes through siteRoute.
import { t } from '../../../core/src/strings.js';
import { sanitiseHours, isOpenNow } from '../../../core/src/hours.js';
import { isPng } from '../util/sniff.js';
import { siteRoute } from '../sites/site-route.js';
import { sitesOf } from '../sites/index.js';
import { siteForVisitor } from '../answers/visitor.js';
import { hexColour, onAccent, glyphOf, appearanceOptions } from '../sites/appearance.js';
import { body, cut, retentionOf, hostName, NAME_MAX, TITLE_MAX, GREETING_MAX } from '../sites/site-input.js';

export const BUBBLE_MAX_BYTES = 65536;
const DATA_PREFIX = 'data:image/png;base64,';
const bad = (key) => ({ reply: { status: 400, body: { error: t(key) } } });

/**
 * The bubble picture from the request: null to remove, else the canonical
 * base64 of a PNG of at most 64 KiB, or the refusal key.
 * @param {unknown} v @returns {{ok:true, image:string|null}|{ok:false, key:string}}
 */
export function bubbleImageOf(v) {
  if (v === null) return { ok: true, image: null };
  if (typeof v !== 'string') return { ok: false, key: 'api.error.bubble-image.not-image' };
  const b64 = v.startsWith(DATA_PREFIX) ? v.slice(DATA_PREFIX.length) : v;
  if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return { ok: false, key: 'api.error.bubble-image.not-image' };
  if (Math.floor((b64.length * 3) / 4) > BUBBLE_MAX_BYTES + 3) return { ok: false, key: 'api.error.bubble-image.too-big' };
  const bytes = Buffer.from(b64, 'base64');
  if (bytes.length > BUBBLE_MAX_BYTES) return { ok: false, key: 'api.error.bubble-image.too-big' };
  if (!isPng(bytes)) return { ok: false, key: 'api.error.bubble-image.wrong-type' };
  return { ok: true, image: bytes.toString('base64') };
}

export function routes(ctx) {
  const { store } = ctx;
  const sites = () => sitesOf(ctx);
  return [
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/retention', notFound: 'api.error.generic.unknown-tenant', checkFirst: true,
      check: (req) => {
        const r = retentionOf(body(req, { retention_days: 'any' }).retention_days);
        return r.ok ? { input: r.days } : bad('api.error.retention.invalid');
      },
      commit: async (site, { input }) => {
        const r = await store.setRetention(site.id, input);
        if (!r) return { status: 404, body: { error: t('api.error.generic.unknown-tenant') } };
        return { body: { retention_days: r.retention_days, purged: r.purged }, files: r.files };
      },
    }),
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/enabled', notFound: 'api.error.generic.unknown-tenant', checkFirst: true,
      check: (req) => {
        const v = body(req, { enabled: 'any' }).enabled;
        return typeof v === 'boolean' ? { input: v } : bad('api.error.enabled.invalid');
      },
      commit: async (site, { input, req }) => {
        await store.updateTenant(site.id, { enabled: input });
        req.log.warn({ site: site.id, enabled: input, by: req.erCaller?.email ?? req.erCaller?.prefix }, 'assistant switched');
        return { body: { enabled: input } };
      },
    }),
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/hours', notFound: 'api.error.generic.unknown-tenant',
      check: (req) => ({ input: body(req, {}).hours }),
      commit: async (site, { input }) => {
        const r = sanitiseHours(input, site.hours);
        if (r.ok === false) return { status: 400, body: { error: r.error } };
        await store.updateTenant(site.id, { hours: r.hours });
        return { body: { hours: r.hours, open_now: isOpenNow(r.hours, sites().now()) } };
      },
    }),
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/greeting', notFound: 'api.error.generic.unknown-tenant',
      check: (req) => ({ input: cut(body(req, { greeting: 'string' }).greeting, GREETING_MAX) }),
      commit: async (site, { input }) => {
        await store.updateTenant(site.id, { greeting: input });
        return { body: { greeting: input } };
      },
    }),
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/name', notFound: 'api.error.generic.no-such-site',
      check: (req) => ({ input: cut(body(req, { name: 'string' }).name, NAME_MAX) }),
      commit: async (site, { input }) => {
        const host = hostName(site.site_url);
        const name = input || host || site.name;
        await store.updateTenant(site.id, { name });
        return { body: { name, is_default: name === host } };
      },
    }),
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/title', notFound: 'api.error.generic.unknown-tenant',
      check: (req) => ({ input: cut(body(req, { bot_title: 'string' }).bot_title, TITLE_MAX) }),
      commit: async (site, { input }) => {
        await store.updateTenant(site.id, { bot_title: input });
        return { body: { bot_title: input } };
      },
    }),
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/appearance', notFound: 'api.error.generic.no-such-site',
      check: (req) => {
        const b = body(req, { accent: 'any', position: 'any', icon: 'any' });
        const accent = hexColour(b.accent);
        if (!accent) return bad('api.error.appearance.invalid-colour');
        const on = onAccent(accent);
        if (!on) return bad('api.error.appearance.too-light');
        const position = typeof b.position === 'string' ? b.position.trim().toLowerCase() : '';
        if (position !== 'left' && position !== 'right') return bad('api.error.appearance.invalid-position');
        return { input: { accent, position, icon: glyphOf(b.icon), on } };
      },
      commit: async (site, { input }) => {
        await store.updateTenant(site.id, { accent_color: input.accent, widget_position: input.position, bubble_icon: input.icon });
        return { body: { accent: input.accent, position: input.position, icon: input.icon, on_accent: input.on } };
      },
    }),
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/bubble-image', notFound: 'api.error.generic.no-such-site',
      check: (req) => {
        const r = bubbleImageOf(body(req, {}).image);
        return r.ok ? { input: r.image } : bad(/** @type {any} */ (r).key);
      },
      commit: async (site, { input }) => {
        await store.updateTenant(site.id, { bubble_image: input });
        return { body: { ok: true, image: input !== null } };
      },
    }),
    {
      method: 'GET', url: '/api/tenants/:id/bubble.png', access: 'public',
      handler: async (req, reply) => {
        const site = await siteForVisitor(ctx, String(req.params.id).toLowerCase(), sites().now());
        const none = { error: t('api.error.bubble-image.none') };
        if (!site) return reply.code(404).send(none);
        if (site.enabled === false) return reply.code(503).send({ error: t('api.error.upload.switched-off'), code: 'disabled' });
        if (typeof site.bubble_image !== 'string' || site.bubble_image === '') return reply.code(404).send(none);
        const bytes = Buffer.from(site.bubble_image, 'base64');
        if (!isPng(bytes)) return reply.code(404).send(none);
        reply.header('Content-Type', 'image/png');
        reply.header('X-Content-Type-Options', 'nosniff');
        reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
        reply.header('Cache-Control', 'public, max-age=300');
        return reply.code(200).send(bytes);
      },
    },
    {
      method: 'GET', url: '/api/appearance-options', access: 'auth',
      handler: async () => appearanceOptions(),
    },
  ];
}
