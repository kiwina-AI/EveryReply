// The Overview and its dismissals. A dismissal is stored inside the site's
// queue; an address row's dismissal belongs to the installation (setting
// public_url_dismissed). Reading the Overview sweeps stale dismissals
// in the background.
import { t } from '../../../core/src/strings.js';
import { siteRoute, siteIdOf } from '../sites/site-route.js';
import { sitesOf } from '../sites/index.js';
import { overviewOf } from '../sites/overview.js';
import { withDismissal } from '../sites/dismissals.js';
import { servicesOf } from '../services/index.js';
import { body } from '../sites/site-input.js';
import { QUESTION_MAX } from './ask.js';
import { cutText } from '../../../core/src/cut.js';

/** The longest key an attention row carries: a kind, a colon and a question. */
export const DISMISSAL_KEY_MAX = QUESTION_MAX + 64;

export function routes(ctx) {
  const { store } = ctx;
  return [
    {
      method: 'GET', url: '/api/tenants/:id/overview', access: 'auth',
      handler: async (req, reply) => {
        const id = siteIdOf(req);
        const site = id ? await store.getTenant(id) : null;
        if (!site) return reply.code(404).send({ error: t('api.error.generic.no-such-site') });
        const out = await overviewOf(ctx, site);
        sitesOf(ctx, req.server.log).dismissals.sweep(site.id).catch(() => { /* logged by the sweeper */ });
        return out;
      },
    },
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/attention', notFound: 'api.error.generic.no-such-site',
      check: (req) => {
        const b = body(req, { key: 'any', dismissed: 'any' });
        // A row's key is a prefix and at most a question's length: anything longer names no row.
        const key = typeof b.key === 'string' ? cutText(b.key.trim(), DISMISSAL_KEY_MAX) : '';
        if (!key) return { reply: { status: 400, body: { error: t('api.error.attention.key-required') } } };
        return { input: { key, on: b.dismissed !== false } };
      },
      commit: async (site, { input }) => {
        let list = site.dismissed ?? [];
        if (input.key.startsWith('address:')) {
          await store.patchSettings({ public_url_dismissed: input.on ? input.key : null });
          servicesOf(ctx).publicUrl.dismissed(input.on ? input.key : null);
          list = withDismissal(list, input.key, false);
        } else {
          list = withDismissal(list, input.key, input.on);
        }
        if (list.length !== (site.dismissed ?? []).length || list.some((k, i) => k !== site.dismissed[i])) {
          await store.updateTenant(site.id, { dismissed: list });
        }
        return { body: { dismissed: list } };
      },
    }),
  ];
}
