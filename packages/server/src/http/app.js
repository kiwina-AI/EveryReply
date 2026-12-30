// Builds the HTTP server: framework limits, the pipeline hooks in their fixed
// order, CORS, the error handler, and every route from the route modules.
import { SESSION_ID_MAX } from '../../../core/src/store-rules.js';
import Fastify, { LogController } from 'fastify';
import { trustProxyFn, clientIp, requestHost } from './client.js';
import { Limiter, rateLimitHook, BUCKETS } from './ratelimit.js';
import { originLockHook, accessHook, headersHook, pathOf } from './pipeline.js';
import { loadRouteModules } from './routes.js';
import { redactQuery, redactPath } from './log-redact.js';
import { addMultipartParser } from './multipart.js';

export const BODY_LIMIT = 1048576;

/**
 * @param {object} ctx  services shared by every route (config, store, identify, ...)
 * @param {{routeModules?:Array<{name:string, mod:any}>, extraBuckets?:any[], logger?:any}} [opts]
 */
export async function buildApp(ctx, opts = {}) {
  const config = ctx.config;
  const app = Fastify({
    trustProxy: trustProxyFn(config.TRUST_PROXY),
    requestTimeout: 120000,
    connectionTimeout: 0,
    bodyLimit: BODY_LIMIT,
    // A path value fits the longest stored value written out in a path: a session id at its
    // bound, every code unit percent-encoded as three bytes (nine characters).
    routerOptions: { maxParamLength: Math.max(100, SESSION_ID_MAX * 9) },
    onProtoPoisoning: 'remove',
    onConstructorPoisoning: 'remove',
    return503OnClosing: true,
    logger: opts.logger ?? false,
    logController: new LogController({ disableRequestLogging: true }),
  });
  app.decorate('erConfig', config);

  app.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: BODY_LIMIT }, (req, body, done) => {
    const text = String(body);
    if (text.trim() === '') return done(null, {});
    try { done(null, parseJsonSafe(text)); } catch (err) {
      err.statusCode = 400;
      done(err, undefined);
    }
  });

  addMultipartParser(app, BODY_LIMIT);

  const limiter = ctx.limiter ?? new Limiter({ windowMs: config.RATE_LIMIT_WINDOW_MS, maxKeys: config.RATE_LIMIT_MAX_KEYS });
  ctx.limiter = limiter;

  app.addHook('onRequest', async (req) => { req.erPath = pathOf(req.url); });
  // The origin is echoed before any refusal is written, so a widget on another
  // site reads a refusal (a rate limit among them) rather than a network failure.
  app.addHook('onRequest', corsOriginHook());
  app.addHook('onRequest', originLockHook(config));
  app.addHook('onRequest', rateLimitHook(limiter, [...BUCKETS, ...(opts.extraBuckets ?? [])], config, app.log));
  app.addHook('onRequest', corsHook());
  app.addHook('onRequest', accessHook(ctx.identify));
  app.addHook('onSend', headersHook(ctx));
  app.addHook('onResponse', async (req, reply) => {
    req.log.info({ method: req.method, path: redactPath(req.erPath), query: redactQuery(req.url), host: requestHost(req),
      client: clientIp(req), port: req.socket?.remotePort, status: reply.statusCode }, 'request');
  });

  app.setErrorHandler((/** @type {any} */ err, /** @type {any} */ req, reply) => {
    if (err.code === 'FST_ERR_MAX_PARAM_LENGTH') {
      return reply.code(404).send({ statusCode: 404, error: 'Not Found', message: `Route ${req.method}:${pathOf(req.url)} not found` });
    }
    const tooLarge = req.routeOptions?.config?.erTooLarge;
    if (err.code === 'FST_ERR_CTP_BODY_TOO_LARGE' && typeof tooLarge === 'function') {
      const o = tooLarge();
      return reply.code(o.status).send(o.body);
    }
    const status = err.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ statusCode: status, code: err.code ?? 'FST_ERR', error: reasonPhrase(status), message: err.message });
    }
    req.log.error({ err }, 'request failed');
    return reply.code(500).send({ statusCode: 500, error: 'Internal Server Error', message: 'Internal Server Error' });
  });

  for (const { mod } of opts.routeModules ?? await loadRouteModules()) {
    for (const r of mod.routes(ctx)) registerRoute(app, r);
  }
  return app;
}

/** Register one route-table entry with its access declaration attached. */
export function registerRoute(app, r) {
  app.route({
    method: r.method, url: r.url, schema: r.schema, handler: r.handler, bodyLimit: r.bodyLimit,
    ...(r.preParsing ? { preParsing: r.preParsing } : {}),
    config: { ...(r.config ?? {}), erAccess: r.access, erAdminOnly: r.adminOnly ?? null },
  });
}

/** JSON.parse that drops __proto__ and constructor keys at every depth. */
export function parseJsonSafe(text) {
  return JSON.parse(text, (k, v) => (k === '__proto__' || k === 'constructor' ? undefined : v));
}

/**
 * Any origin may call the public routes from a script. Credentials are never
 * allowed (the response hook removes the header), cookies never travel on such
 * a request, and CORS is no defence against cross-site requests here.
 */
function corsOriginHook() {
  return async (req, reply) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && origin) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
    }
  };
}

function corsHook() {
  return async (req, reply) => {
    if (req.method === 'OPTIONS' && req.headers['access-control-request-method']) {
      reply.header('Access-Control-Allow-Methods', 'GET,HEAD,PUT,PATCH,POST,DELETE');
      const h = req.headers['access-control-request-headers'];
      if (typeof h === 'string') reply.header('Access-Control-Allow-Headers', h);
      return reply.code(204).send();
    }
  };
}

const PHRASES = { 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 408: 'Request Timeout', 413: 'Payload Too Large', 415: 'Unsupported Media Type', 429: 'Too Many Requests' };
function reasonPhrase(status) { return PHRASES[status] ?? 'Bad Request'; }
