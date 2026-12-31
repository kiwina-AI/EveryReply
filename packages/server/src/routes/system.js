// The System screen: installation information, the operator's price and the
// published-list lookup, the Server Address and the console restart. No runtime
// version, path or host detail is disclosed.
import { t } from '../../../core/src/strings.js';
import { VERSION } from '../release.js';
import { servicesOf } from '../services/index.js';
import { bodyObject, checkTypes } from '../services/request-shape.js';
import { pricingView, planPriceSave, pricingLookup } from '../services/pricing.js';
import { originOf } from '../services/public-url.js';

const SETTING_ADMIN = { key: 'api.error.setting.change-admin-only' };

export function routes(ctx) {
  const { store, config } = ctx;
  const supervised = () => config.PROCESS_SUPERVISED === true;

  return [
    {
      method: 'GET', url: '/api/system', access: 'auth',
      handler: async () => {
        const sv = servicesOf(ctx);
        return {
          version: VERSION,
          ...(await sv.publicUrl.view()),
          uptime_s: Math.max(0, Math.floor((sv.now() - sv.startedAt) / 1000)),
          storage: store.kind === 'postgres' ? 'postgres' : 'json',
          restartable: supervised(),
          pricing: await pricingView(sv, config),
          supervised_note: supervised() ? '' : t('api.system.supervised-note'),
        };
      },
    },
    {
      method: 'POST', url: '/api/system/pricing', access: 'auth', adminOnly: SETTING_ADMIN,
      handler: async (req, reply) => {
        const r = planPriceSave(bodyObject(req));
        if (!r.ok) return reply.code(400).send({ error: r.error });
        await store.patchSettings(r.patch);
        req.log.info({ by: req.erCaller.email, ...r.patch }, 'operator price changed');
        return pricingView(servicesOf(ctx), config);
      },
    },
    {
      method: 'GET', url: '/api/system/pricing/lookup', access: 'auth',
      handler: async () => pricingLookup(servicesOf(ctx), config),
    },
    {
      method: 'POST', url: '/api/system/public-url', access: 'auth', adminOnly: SETTING_ADMIN,
      handler: async (req, reply) => {
        const sv = servicesOf(ctx);
        const b = checkTypes(bodyObject(req), { url: 'string' });
        if ((await sv.publicUrl.view()).public_url_locked) return reply.code(409).send({ error: t('api.error.system.public-url-locked') });
        const origin = originOf(typeof b.url === 'string' ? b.url.trim() : '');
        if (!origin) return reply.code(400).send({ error: t('api.error.system.public-url-invalid') });
        if ((await sv.publicUrl.save(origin, req.log)) === 'locked') return reply.code(409).send({ error: t('api.error.system.public-url-locked') });
        req.log.info({ by: req.erCaller.email, address: origin }, 'server address changed');
        const v = await sv.publicUrl.view();
        return { public_url: v.public_url, public_url_warn: v.public_url_warn, public_url_alert: v.public_url_alert };
      },
    },
    {
      // Supervision is checked before the caller kind, so no adminOnly here.
      method: 'POST', url: '/api/system/restart', access: 'auth',
      handler: async (req, reply) => {
        if (!supervised()) return reply.code(409).send({ error: t('api.error.system.not-supervised'), code: 'not_supervised' });
        if (req.erCaller?.kind !== 'user') return reply.code(403).send({ error: t('api.error.system.restart-user-only'), code: 'user_only' });
        req.log.warn({ by: req.erCaller.email }, 'restart requested');
        servicesOf(ctx).restart.after(ctx.shutdown ? { close: ctx.shutdown } : req.server, reply.raw);
        return { ok: true, restarting: true };
      },
    },
  ];
}
