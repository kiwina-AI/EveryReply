// POST /api/tenants/:id/suggest: draft curated answers from the site's own pages
// and save them live, inside the site's queue. Every
// drafted answer has passed deliverAnswer in draftStarter.
import { t } from '../../../core/src/strings.js';
import { isId } from '../../../core/src/ids.js';
import { withoutKeys } from '../../../core/src/text.js';
import { LlmError, LLM_CODES } from '../../../core/src/llm-error.js';
import { draftStarter } from '../../../core/src/answer-starter.js';
import { servicesOf } from '../services/index.js';
import { answersOf } from '../answers/service.js';

export function routes(ctx) {
  const store = ctx.store;
  const unknown = () => ({ error: t('api.error.generic.unknown-tenant') });
  return [{
    method: 'POST', url: '/api/tenants/:id/suggest', access: 'auth',
    handler: async (req, reply) => {
      const sv = servicesOf(ctx);
      const started = sv.now();
      const id = String(req.params.id);
      const site = isId(id) ? await store.getTenant(id) : null;
      if (!site) return reply.code(404).send(unknown());
      const svc = answersOf(ctx);
      let r;
      try {
        const documents = await store.listDocumentChunks(site.id);
        r = await svc.run(() => draftStarter({ site, documents }, {
          model: () => sv.llm, readPage: svc.readerFor(site, 'background'), scope: { tenantId: site.id, demo: Boolean(site.expires_at) },
        }));
      } catch (err) {
        if (!(err instanceof LlmError)) throw err;
        if (err.code === LLM_CODES.QUOTA) return { error: t('api.error.suggest.quota-exceeded'), code: 'quota_exceeded', added: 0 };
        if (err.code === LLM_CODES.CONFIG) return reply.code(503).send({ error: withoutKeys(err.message) });
        return reply.code(502).send({ error: withoutKeys(err.message) });
      }
      const elapsed = () => Math.max(0, Math.round(sv.now() - started));
      if (r.code) return { added: 0, overrides: [], code: r.code, trace: r.trace, elapsed_ms: elapsed() };
      const w = await ctx.siteLocks.siteWrite(store, id, () => store.addOverrides(id, r.items));
      if (w.gone || !w.value) return reply.code(404).send(unknown());
      return { added: w.value.length, overrides: w.value, code: null, trace: r.trace, elapsed_ms: elapsed() };
    },
  }];
}
