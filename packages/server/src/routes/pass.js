// POST /api/tenants/:id/pass: a visitor's solved challenge becomes a pass bound
// to the site and the visitor's network. A browser's fault report is recorded at
// most once a minute, names only this site or this server, and
// never changes who is admitted. Demonstrations are never checked.
import { t } from '../../../core/src/strings.js';
import { inScope, tryUrl, baseHost } from '../../../core/src/scope.js';
import { networkOf } from '../../../core/src/ip.js';
import { randomToken } from '../../../core/src/hmac.js';
import { dayPeriod } from '../../../core/src/spend-store.js';
import { issuePass, isArmed, ttlMinutes, PASS_KEY_SECRET } from '../../../core/src/turnstile.js';
import { verifyTurnstile } from '../../../core/src/turnstile-verify.js';
import { clientIp } from '../http/client.js';
import { servicesOf } from '../services/index.js';
import { siteForVisitor } from '../answers/visitor.js';
import { bodyObject } from '../services/request-shape.js';
import { faultOf, epochOf, cleanCode, cleanToken, SECRET_NAME, FAULT_FIELDS } from '../services/turnstile-state.js';

const ONCE_MS = 60_000;

/** The reporting website's host, kept only when it is this server or within the site's scope. */
function reportedHost(req, site, ownOrigin) {
  const raw = typeof req.headers.origin === 'string' && req.headers.origin !== 'null' ? req.headers.origin : req.headers.referer;
  const u = typeof raw === 'string' ? tryUrl(raw) : null;
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return '';
  // This server's own host is the configured Server Address, never the request's Host header, which the caller writes.
  const own = new Set();
  const o = ownOrigin ? tryUrl(ownOrigin) : null;
  if (o) own.add(o.hostname.toLowerCase());
  if (own.has(u.hostname.toLowerCase()) || inScope(u, baseHost(site.site_url) ?? '')) return u.hostname.toLowerCase();
  return '';
}

export function routes(ctx) {
  const store = ctx.store;
  return [{
    method: 'POST', url: '/api/tenants/:id/pass', access: 'public',
    handler: async (req, reply) => {
      // A pass is a credential: no cache keeps one, whatever the answer.
      reply.header('Cache-Control', 'no-store');
      const sv = servicesOf(ctx);
      const nowMs = sv.now();
      const site = await siteForVisitor(ctx, String(req.params.id), nowMs);
      if (!site) return reply.code(404).send({ error: t('api.error.generic.unknown-tenant') });
      const demo = Boolean(site.expires_at);
      if (site.enabled === false) return reply.code(503).send({ error: t('api.error.upload.switched-off'), code: 'disabled' });
      const s = await store.getSettings();
      const secret = await store.getSecret(SECRET_NAME);
      if (demo || !isArmed(s.turnstile_enabled, s.turnstile_site_key, Boolean(secret))) return { required: false };
      const b = bodyObject(req);
      const token = cleanToken(b.token);
      const today = dayPeriod(nowMs);
      if (!token) {
        const code = cleanCode(b.error_code);
        if (code) {
          const last = epochOf(s.turnstile_fault_at);
          if (last === null || nowMs - last >= ONCE_MS) {
            await store.patchSettings({ turnstile_fault_code: code, turnstile_fault_host: reportedHost(req, site, sv.publicUrl.origin()), turnstile_fault_at: String(nowMs) });
          }
          await store.addUsage('turnstile:reported', today, { calls: 1 });
          return { required: true, recorded: true };
        }
      }
      const ip = clientIp(req);
      const result = await verifyTurnstile({ fetch: sv.turnstileFetch, secret, token, remoteip: ip || null });
      sv.breaker.record(result);
      if (result.outcome === 'unknown') return { required: false, degraded: true };
      if (result.outcome !== 'genuine') return reply.code(403).send({ error: t('api.error.pass.rejected'), code: 'rejected' });
      const ttl = ttlMinutes(s.turnstile_ttl_minutes);
      const key = ctx.keys?.turnstile ?? await store.getOrCreateSecret(PASS_KEY_SECRET, () => randomToken(32));
      const pass = await issuePass(key, site.id, networkOf(ip), ttl, nowMs);
      /** @type {Record<string, string|null>} */
      const patch = {};
      if (epochOf(s.turnstile_proved_at) === null) patch.turnstile_proved_at = String(nowMs);
      const lastPass = epochOf(s.turnstile_last_pass_at);
      if (lastPass === null || nowMs - lastPass >= ONCE_MS || faultOf(s)) {
        patch.turnstile_last_pass_at = String(nowMs);
        for (const f of FAULT_FIELDS) patch[f] = null;
      }
      if (s.turnstile_muted_fault) patch.turnstile_muted_fault = null;
      if (Object.keys(patch).length) await store.patchSettings(patch);
      await store.addUsage('turnstile:passed', today, { calls: 1 });
      return { required: true, pass, expires_at: Math.floor(nowMs / 1000) + ttl * 60 };
    },
  }];
}
