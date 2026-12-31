// Start-up in this order: settings file, configuration, store, keys,
// setup link, HTTP server, routes, warnings, listen. A failure before listening
// stops the process.
import { nowMs } from './util/clock.js';
import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { readConfig } from '../../core/src/config.js';
import { parseEnvText, applyEnvFile } from './config/env-file.js';
import { openStore } from './store/index.js';
import { buildApp } from './http/app.js';
import { Limiter } from './http/ratelimit.js';
import { createIdentify } from './auth/identify.js';
import { createActivity } from './auth/activity.js';
import { mintSetupToken } from './auth/setup-token.js';
import { setupBlock } from './auth/setup-block.js';
import { readCommit } from './release.js';
import { startupWarnings } from './config/warnings.js';
import { createSiteLocks } from './sites/site-write.js';
import { spendStoreOf } from './store/spend-adapter.js';
import { createSettingsFile, settingsFilePath } from './config/settings-file.js';
import { reconcileLlmEnv } from './services/llm-env.js';
import { addressInForce } from './config/server-address.js';
import { createServices, startServices } from './services/index.js';
import { listenAdminSocket } from './admin-socket.js';
import { createSites } from './sites/index.js';
import { createPreview } from './preview/service.js';
import { createPreviewTickets } from './preview/tickets.js';
import { createTextRenderer } from '../../core/src/render-text.js';
import { createProviderFetch } from '../../core/src/provider-fetch.js';
import { createAnswerService } from './answers/service.js';
import { matchCurated } from '../../core/src/answer-match.js';
import { classifySites } from './jobs/classify-sites.js';
import { scheduleCatalogueHeal } from './jobs/heal-catalogues.js';
import { scheduleRetentionSweep } from './jobs/retention-sweep.js';
import { privateAddress } from './preview/service.js';
import { scheduleOverviewSweep } from './jobs/overview-sweep.js';
import { LOG_SERIALIZERS } from './http/log-scrub.js';

/** Read the installation's settings file and apply it over the environment. */
export async function loadEnvironment(env, log) {
  const file = settingsFilePath(env);
  try {
    return applyEnvFile(env, parseEnvText(await readFile(file, 'utf8')));
  } catch (err) {
    if (err.code !== 'ENOENT') log.warn({ path: file, code: err.code }, 'env file not read');
    return { ...env };
  }
}

/**
 * Everything a running server shares: configuration, store, keys and services.
 * The boot path: startServer and every test that needs a server use it.
 * @param {Record<string,string|undefined>} processEnv
 * @param {{logger?:any, fetchImpl?:typeof fetch, exit?:(code:number)=>void, now?:()=>number,
 *   beforeContext?:(store:any)=>Promise<void>, inject?:Record<string, any>}} [o]
 *   beforeContext seeds a test store before boot reads it; inject adds test seams (fetchTransport, resolve,
 *   renderFetch, and previewRenderer and previewDisk for the Preview service).
 */
export async function createContext(processEnv, o = {}) {
  const bootLog = o.logger ?? console;
  let env = await loadEnvironment(processEnv, bootLog);
  let { config, warnings } = readConfig(env);
  const store = await openStore(config);
  if (o.beforeContext) await o.beforeContext(store);
  const reconciled = await reconcileLlmEnv({ processEnv, env, settingsFile: createSettingsFile(settingsFilePath(config)), store, log: bootLog });
  if (reconciled.changed.length) {
    env = reconciled.env;
    ({ config, warnings } = readConfig(env));
  }
  const secret = () => randomBytes(32).toString('base64url');
  const keys = {
    session: Buffer.from(await store.getOrCreateSecret('session_key', secret), 'utf8'),
    turnstile: await store.getOrCreateSecret('turnstile_key', secret),
    turn: await store.getOrCreateSecret('turn_key', secret),
  };
  const settings = await store.getSettings();
  const activity = createActivity({ defaultMs: config.IDLE_TIMEOUT_MS, now: o.now,
    readStoredMinutes: async () => (await store.getSettings()).idle_timeout_minutes });
  const limiter = new Limiter({ windowMs: config.RATE_LIMIT_WINDOW_MS, maxKeys: config.RATE_LIMIT_MAX_KEYS, now: o.now });
  const serverAddress = { stored: addressInForce(env, settings) };
  /** @type {any} */
  const ctx = { config, warnings, store, keys, activity, limiter, env, processEnv, commit: readCommit(config), serverAddress,
    publicOrigin: () => serverAddress.stored, siteLocks: createSiteLocks(), spendStore: spendStoreOf(store), reconciled: reconciled.changed,
    ...(o.now ? { now: o.now } : {}), ...(o.inject ?? {}) };
  ctx.identify = createIdentify({ store, config, limiter, activity, keys, now: o.now });
  ctx.services = createServices(ctx, { log: bootLog, fetchImpl: o.fetchImpl, exit: o.exit, now: o.now });
  await startServices(ctx.services);
  return ctx;
}

/**
 * @param {Record<string,string|undefined>} processEnv
 * @param {{logger?:any, stderr?:(s:string)=>void, logStream?:{write:(s:string)=>void}, fetchImpl?:typeof fetch,
 *   exit?:(code:number)=>void, routeModules?:any[]}} [o]
 *   logStream receives every structured log line (tests capture it here).
 */
export async function startServer(processEnv, o = {}) {
  const ctx = await createContext(processEnv, o);
  const { config, store } = ctx;
  /** @type {any} */ let app; /** @type {any} */ let wired; /** @type {any} */ let adminSocket; let port = 0;
  try {
    const stderr = o.stderr ?? ((s) => process.stderr.write(s));
    if ((await store.countAdmins()) === 0) {
      const token = await mintSetupToken(store, config.SETUP_TOKEN_TTL_MS, nowMs(ctx));
      stderr(setupBlock({ base: ctx.publicOrigin(), port: config.PORT, token, ttlMs: config.SETUP_TOKEN_TTL_MS }));
    } else await store.deleteSecret('setup_token');

    const logger = { level: config.LOG_LEVEL, serializers: LOG_SERIALIZERS, ...(o.logStream ? { stream: o.logStream } : {}) };
    app = await buildApp(ctx, { logger, routeModules: o.routeModules });
    await installOptionalTry(ctx, app);
    wired = await wireServer(ctx, app, { jobs: true });
    for (const w of startupWarnings(config, ctx.warnings)) app.log.warn(w.fields ?? {}, w.text);
    await app.listen({ port: config.PORT, host: '0.0.0.0' });
    port = /** @type {import('node:net').AddressInfo} */ (app.server.address()).port;
    if (config.PORT_FILE) {
      await writeFile(config.PORT_FILE, String(port));
      app.log.info({ port }, 'reported bound port');
    }
    adminSocket = await listenAdminSocket(ctx, { log: app.log });
    // The console's restart stops the server as a signal does: jobs, pending writes and the store finish first.
    ctx.shutdown = closeAll;
  } catch (err) {
    // A start that fails part-way leaves nothing open behind it: no job, socket, listener or store connection.
    // wired.close() closes the app with it; the app is closed alone only before it is wired.
    for (const closer of [wired ?? app, adminSocket, store]) {
      try { await closer?.close(); } catch { /* the start's own failure is the one reported */ }
    }
    throw err;
  }
  return { app, ctx, port, close: async (/** @type {string} */ signal = '') => {
    if (signal) app.log.info({ signal }, 'shutting down');
    await closeAll();
  } };

  async function closeAll() {
    await wired.close();
    await adminSocket?.close();
    await store.close();
  }
}

/**
 * Import an optional module. Only the module's own absence is tolerated (null);
 * any other failure to load it, a missing dependency inside it included, stops the start.
 * @param {() => Promise<any>} load @param {string} name the specifier or path a missing module is reported under
 */
export async function importOptional(load, name) {
  try {
    return await load();
  } catch (err) {
    // only the module's own absence is tolerated; a fault inside it stops the start
    if (err?.code !== 'ERR_MODULE_NOT_FOUND' || !String(err.message).startsWith(`Cannot find package '${name}' `)) throw err;
    return null;
  }
}

/**
 * The Try feature, when its package is installed: its routes, buckets and sweep
 * are registered on the app before the wiring. Without the package nothing is
 * registered; any other failure to load it stops the start.
 * @param {any} ctx @param {any} app
 */
export async function installOptionalTry(ctx, app) {
  const tryModule = await importOptional(() => import('@everyreply/try'), '@everyreply/try');
  tryModule?.installTryFeature(ctx, app);
  return Boolean(tryModule);
}

/**
 * The services that need the HTTP app: sites, answers, the post-write hook and
 * the background jobs. startServer and every test server use this one wiring.
 * @param {any} ctx @param {any} app @param {{jobs?:boolean}} [o]
 */
export async function wireServer(ctx, app, o = {}) {
  ctx.log = app.log;
  ctx.curatedMatch = matchCurated;
  ctx.sites = createSites(ctx, { log: app.log });
  await ctx.sites.addressKinds.load();
  const providerFetch = createProviderFetch({ config: ctx.config, fetchImpl: ctx.renderFetch });
  const textRenderer = createTextRenderer({ config: ctx.config, providerFetch, log: app.log,
    checkRobots: (url, consent) => ctx.sites.reader().checkRobots(url, consent),
    isPrivate: privateAddress(ctx) });
  ctx.renderer = textRenderer.configured ? textRenderer : null;
  ctx.answers = createAnswerService(ctx);
  ctx.previewTickets = createPreviewTickets(ctx);
  ctx.preview = createPreview(ctx, { fetchImpl: ctx.renderFetch, renderer: ctx.previewRenderer, disk: ctx.previewDisk });
  ctx.previewWarm = ctx.preview.warm;
  await ctx.preview.load();
  app.addHook('onResponse', afterSiteWrite(ctx));
  const stops = [];
  if (o.jobs) {
    await classifySites(ctx, app.log);
    stops.push(scheduleCatalogueHeal(ctx, app.log), scheduleRetentionSweep(ctx, app.log), scheduleOverviewSweep(ctx, app.log));
    ctx.previewWarm();
  }
  return {
    close: async () => {
      const jobs = stops.map((stop) => stop());
      // New connections stop first; in-flight requests, the work they started and a job's pass then finish.
      await app.close();
      await Promise.all(jobs);
      await ctx.sites.learner.idle();
      await ctx.answers.settled();
      await ctx.preview.warm.settled();
      await ctx.preview.renders.settled();
    },
  };
}

const NO_SWEEP = new Set(['ask', 'upload', 'pass', 'attention']);

/** After every successful write under /api/tenants/:id/, stale dismissals of that site are swept. */
function afterSiteWrite(ctx) {
  return async (req, reply) => {
    if (req.method === 'GET' || req.method === 'HEAD' || reply.statusCode >= 400) return;
    const m = /^\/api\/tenants\/([^/]+)\/([^/]+)/.exec(req.erPath ?? '');
    if (!m || NO_SWEEP.has(m[2])) return;
    ctx.sites.dismissals.sweep(m[1]).catch((err) => req.log.warn({ code: err?.code }, 'dismissal sweep failed'));
  };
}
