// The request pipeline in its fixed order: origin lock, rate limit, access
// control; on the way out the session renewal cookie and the global headers.
import { nowS } from '../util/clock.js';
import { safeEqual } from '../../../core/src/safe-equal.js';
import { t } from '../../../core/src/strings.js';
import { plainPath, WRITE_METHODS } from './routes.js';
import { sessionCookie, signToken } from '../auth/session.js';
import { secureCookie } from './cookies.js';

export function pathOf(rawUrl) {
  const q = rawUrl.indexOf('?');
  return q < 0 ? rawUrl : rawUrl.slice(0, q);
}

export function originLockHook(config) {
  const secret = config.ORIGIN_SECRET;
  const header = config.ORIGIN_HEADER;
  return async (req, reply) => {
    if (!secret || req.erPath === '/health') return;
    const got = req.headers[header];
    if (!safeEqual(typeof got === 'string' ? got : '', secret)) return reply.code(403).send('');
  };
}

const unauthenticated = () => ({ error: t('api.error.generic.sign-in-required'), code: 'unauthenticated' });
const readOnly = () => ({ error: t('api.error.auth.read-only-key'), code: 'read_only_key' });

/** Access control from the route table; handlers never authenticate themselves. */
export function accessHook(identify) {
  return async (req, reply) => {
    const rc = req.routeOptions?.config ?? {};
    const isPublic = rc.erAccess === 'public' && plainPath(req.erPath);
    const write = WRITE_METHODS.has(req.method);
    if (isPublic) {
      if (write && identify.hasBearer(req)) {
        const c = await identify(req);
        if (c && c.scope !== 'full') return reply.code(403).send(readOnly());
      }
      return;
    }
    const caller = await identify(req);
    if (!caller) {
      if (rc.erAccess === 'console' && req.erPath === '/') return;
      return reply.code(401).send(unauthenticated());
    }
    if (caller.scope !== 'full' && write) return reply.code(403).send(readOnly());
    if (rc.erAdminOnly && caller.kind !== 'user') {
      const body = { error: t(rc.erAdminOnly.key) };
      if (rc.erAdminOnly.code) body.code = rc.erAdminOnly.code;
      return reply.code(403).send(body);
    }
  };
}

/** Outgoing headers: nosniff, no-store for identified API answers, session renewal. */
export function headersHook(ctx) {
  return async (req, reply, payload) => {
    if (!reply.hasHeader('x-content-type-options')) reply.header('X-Content-Type-Options', 'nosniff');
    // CORS reflects any origin; credentials are never allowed, whatever a route set.
    reply.removeHeader('access-control-allow-credentials');
    const caller = req.erCaller;
    if (caller && req.erPath.startsWith('/api/') && !reply.hasHeader('cache-control')) reply.header('Cache-Control', 'no-store');
    if (caller?.kind === 'user' && caller.reissue && !reply.hasHeader('set-cookie')) {
      const s = caller.session;
      const token = signToken(ctx.keys.session, { uid: s.uid, epoch: s.epoch, act: s.act, exp: s.exp });
      const remaining = s.exp - nowS(ctx);
      reply.header('Set-Cookie', sessionCookie(token, remaining, secureCookie(req, ctx)));
    }
    return payload;
  };
}
