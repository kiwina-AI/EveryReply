// Sites: adding one (one per installation, decided at the write), the
// list, re-reading, ignore rules, the page limit, the pages listing and
// deletion (rows first, then files). Every write to an existing
// site goes through siteRoute.
import { t, tn } from '../../../core/src/strings.js';
import { codeOf } from '../../../core/src/read-error.js';
import { failureSentence } from '../../../core/src/read-failure.js';
import { learnWarning } from '../../../core/src/readability.js';
import { THIN_CATALOGUE } from '../../../core/src/catalogue.js';
import { displayTitle } from '../../../core/src/enrich.js';
import { normaliseExcludes, isTooBroad, ruleMatcher, unmatchedRules, searchLimitOf } from '../../../core/src/excludes.js';
import { outboundOrigin } from '../http/outbound-origin.js';
import { sitesOf } from '../sites/index.js';
import { siteRoute, siteIdOf } from '../sites/site-route.js';
import { robotsModeOf, consentOf, countReadable } from '../sites/learn.js';
import { entriesOf } from '../sites/catalogue-merge.js';
import { body, cut, siteAddress, hostName, pageLimitOf, NAME_MAX } from '../sites/site-input.js';

const elapsed = (start) => Math.max(0, Math.round(performance.now() - start));

/** The 422 for a failed read, or a rethrow for anything that is not a read failure. */
function readFailure(err, siteUrl, log) {
  if (codeOf(err) === 'UNKNOWN') throw err;
  log.warn({ site: siteUrl, status: err?.status ?? null, blocked: Boolean(err?.blocked), code: codeOf(err), message: String(err?.message ?? '') }, 'site read failed');
  return { status: 422, body: { error: failureSentence(err, siteUrl), blocked: Boolean(err?.blocked) } };
}

/** The thin-catalogue sentence for a count, or null. @param {number} n */
const thin = (n) => (n <= THIN_CATALOGUE ? tn('api.tenants.thin-index', n) : null);

/** The embed snippet: the Server Address, else this request's scheme, host and port; null when the request names no host. */
function embedOf(ctx, req, id) {
  const origin = outboundOrigin(ctx, req);
  return origin === null ? null : `<script src="${origin}/widget.js?tenant=${id}" async></script>`;
}

/** The "Invalid URL" body. */
function invalidUrl() {
  return { error: t('api.error.tenants.invalid-url') };
}

/** Re-read a site and give titles: inline when the readable count allows. */
async function reread(sites, site, excludes) {
  const learner = sites.learner;
  const mode = robotsModeOf(site);
  // A demonstration is re-read on no one's consent, as it was built.
  const consent = consentOf(site);
  const built = await learner.build(site.site_url, mode, consent);
  let entries = built.entries;
  const readable = countReadable(entries, excludes);
  if (learner.inline(readable)) entries = (await learner.enrich(site.site_url, mode, entries, excludes, consent)).entries;
  return { entries, readable };
}

export function routes(ctx) {
  const { store, config } = ctx;
  return [
    {
      method: 'POST', url: '/api/tenants', access: 'auth',
      handler: async (req, reply) => {
        const start = performance.now();
        const b = body(req, { site_url: 'any', name: 'any' });
        const addr = siteAddress(b.site_url);
        if (addr.ok === false) {
          return reply.code(400).send(addr.blank ? { error: t('api.error.tenants.site-url-required') } : invalidUrl());
        }
        const exists = { error: t('api.error.tenants.site-exists'), code: 'site_exists' };
        if ((await store.listTenants()).length > 0) return reply.code(409).send(exists);
        const sites = sitesOf(ctx, req.server.log);
        await sites.classifySite(addr.url);
        const learner = sites.learner;
        let built;
        try {
          built = await learner.build(addr.url, 'warn', 'owner');
        } catch (err) {
          const r = readFailure(err, addr.url, req.log);
          return reply.code(r.status).send(r.body);
        }
        let entries = built.entries;
        let enrichedAny = false;
        if (learner.inline(entries.length)) {
          try {
            const r = await learner.enrich(addr.url, 'warn', entries, [], 'owner');
            entries = r.entries;
            enrichedAny = r.read > 0;
          } catch (err) {
            req.log.warn({ err: { message: err?.message } }, 'inline titles failed'); // bare slugs are kept
          }
        }
        const probe = await learner.probe(addr.url, 'warn', entries, enrichedAny, 'owner');
        const verdict = learnWarning(probe, entries.length);
        const name = cut(b.name, NAME_MAX) || hostName(addr.url) || '';
        const made = await store.createTenant({ name, site_url: addr.url, site_index: entries });
        if (!made.ok) return reply.code(409).send(exists);
        const id = made.row.id;
        req.log.info({ site: id, pages: entries.length }, 'site added');
        learner.after(id, entries.length);
        ctx.previewWarm?.();
        return {
          id, name: made.row.name, site_url: made.row.site_url, pages_indexed: entries.length,
          warning: verdict.warning, readable: probe.readable, code: verdict.code, elapsed_ms: elapsed(start),
          embed: embedOf(ctx, req, id),
        };
      },
    },
    {
      method: 'GET', url: '/api/tenants', access: 'auth',
      handler: async (req) => {
        if (req.erCaller?.kind === 'user') ctx.previewWarm?.();
        return { tenants: await store.listTenants() };
      },
    },
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/reindex', notFound: 'api.error.generic.unknown-tenant',
      prepare: async (site, _input, req) => {
        try {
          return { prepared: await reread(sitesOf(ctx), site, site.excludes) };
        } catch (err) {
          return { reply: readFailure(err, site.site_url, req.log) };
        }
      },
      commit: async (site, { prepared }) => {
        await sitesOf(ctx).learner.layAndStore(site, prepared.entries, { keepRendered: false });
        return {
          body: { pages_indexed: prepared.readable, warning: thin(prepared.readable) },
          later: () => sitesOf(ctx).learner.after(site.id, prepared.readable),
        };
      },
    }),
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/excludes', notFound: 'api.error.generic.unknown-tenant', checkFirst: true,
      check: (req) => {
        const b = body(req, { excludes: 'string|array' });
        const rules = normaliseExcludes(b.excludes);
        const broad = rules.find((r) => isTooBroad(r));
        if (broad !== undefined) return { reply: { status: 400, body: { error: t('api.error.excludes.too-broad', { rule: broad }) } } };
        return { input: rules };
      },
      prepare: async (site, rules, req) => {
        try {
          return { prepared: await reread(sitesOf(ctx), site, rules) };
        } catch (err) {
          if (codeOf(err) === 'UNKNOWN') throw err;
          req.log.warn({ site: site.id, code: codeOf(err) }, 'site re-read failed; ignore rules saved'); // counts are null
          return { prepared: null };
        }
      },
      commit: async (site, { input: rules, prepared }) => {
        if (!prepared) {
          await store.updateTenant(site.id, { excludes: rules });
          return { body: { excludes: rules, pages_indexed: null, pages_ignored: null, unused_rules: [] } };
        }
        const stored = await sitesOf(ctx).learner.layAndStore(site, prepared.entries, { keepRendered: true, patch: { excludes: rules } });
        const all = entriesOf(stored?.site_index);
        return {
          body: { excludes: rules, pages_indexed: countReadable(all, rules), pages_ignored: all.length - countReadable(all, rules), unused_rules: unmatchedRules(all, rules) },
          later: () => sitesOf(ctx).learner.after(site.id, prepared.readable),
        };
      },
    }),
    siteRoute(ctx, {
      method: 'POST', url: '/api/tenants/:id/page-limit', notFound: 'api.error.generic.no-such-site',
      check: (req) => {
        const r = pageLimitOf(body(req, { limit: 'any' }).limit, config.INDEX_MAX_STORED);
        if (r.ok === false) {
          const error = r.reason === 'too-high' ? t('api.error.page-limit.too-high', { max: config.INDEX_MAX_STORED }) : t('api.error.page-limit.not-whole');
          return { reply: { status: 400, body: { error } } };
        }
        return { input: r.limit };
      },
      commit: async (site, { input }) => {
        await store.updateTenant(site.id, { search_limit: input });
        return { body: { limit: input ?? config.INDEX_MAX_PAGES, is_default: input === null } };
      },
    }),
    {
      method: 'GET', url: '/api/tenants/:id/pages', access: 'auth',
      handler: async (req, reply) => {
        const id = siteIdOf(req);
        const site = id ? await store.getTenant(id) : null;
        if (!site) return reply.code(404).send({ error: t('api.error.generic.no-such-site') });
        return pagesView(sitesOf(ctx, req.server.log), site, config);
      },
    },
    siteRoute(ctx, {
      method: 'DELETE', url: '/api/tenants/:id', notFound: 'api.error.generic.unknown-tenant',
      commit: async (site, { req }) => {
        const r = await store.deleteTenant(site.id);
        if (!r) return { status: 404, body: { error: t('api.error.generic.unknown-tenant') } };
        if (site.expires_at) await store.deleteUsageKey(`try:asked:${site.id}`);
        req.log.warn({ site: site.id, by: req.erCaller?.email ?? req.erCaller?.prefix }, 'site deleted');
        return { body: { deleted: true }, files: r.files };
      },
    }),
  ];
}

/** GET /api/tenants/:id/pages. @param {any} sites @param {any} site @param {any} config */
export function pagesView(sites, site, config) {
  const rules = Array.isArray(site.excludes) ? site.excludes : [];
  const limit = searchLimitOf(site.search_limit, config);
  let n = 0;
  const ignoredBy = ruleMatcher(rules);
  const pages = entriesOf(site.site_index).map((e) => {
    const by = ignoredBy(e.url);
    if (by !== null) return { url: e.url, title: displayTitle(e.title ?? ''), ignored_by: by };
    n += 1;
    return { url: e.url, title: displayTitle(e.title ?? ''), ignored_by: null, beyond_limit: n > limit };
  });
  const readable = n;
  const ignored = pages.length - readable;
  const searchable = Math.min(readable, limit);
  const beyond = Math.max(0, readable - limit);
  const enriching = sites.learner.isEnriching(site.id);
  return {
    pages, ignored, indexed_at: site.indexed_at, available: pages.length, searchable, beyond,
    max_useful_limit: searchable + beyond,
    untitled: enriching ? pages.filter((p) => p.ignored_by === null && !p.title).length : 0,
    limit, is_default: !(Number.isInteger(site.search_limit) && site.search_limit === limit),
    default_limit: config.INDEX_MAX_PAGES, max_limit: config.INDEX_MAX_STORED,
  };
}
