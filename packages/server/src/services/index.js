// The installation-wide services shared by the routes and the question path:
// the price list, the meter, the model adapter with its provider state, the
// Turnstile breaker, the settings file, the Server Address and the restart.
// One instance per server; server.js puts it on ctx.services.
import { nowMs } from '../util/clock.js';
import { createProviderFetch } from '../../../core/src/provider-fetch.js';
import { createPrices } from '../../../core/src/prices.js';
import { createMeter } from '../../../core/src/meter.js';
import { createLlm } from '../../../core/src/llm.js';
import { planLlm } from '../../../core/src/llm-config.js';
import { createBreaker } from '../../../core/src/turnstile.js';
import { reconcileSpendLimit } from '../../../core/src/spend-limit.js';
import { spendStoreOf } from '../store/spend-adapter.js';
import { createSettingsFile, settingsFilePath } from '../config/settings-file.js';
import { createPublicUrl } from './public-url.js';
import { createRestart } from './restart.js';
import { rawText } from './llm-env.js';

/**
 * @param {{config:Readonly<Record<string,any>>, store:import('../store/interface.js').Store,
 *   env?:Record<string,any>, processEnv?:Record<string,any>, spendStore?:any, serverAddress?:{stored:string|null}}} ctx
 * @param {{fetchImpl?:typeof fetch, exit?:(code:number)=>void, now?:() => number, log?:any}} [o]
 */
export function createServices(ctx, o = {}) {
  const { config, store } = ctx;
  const now = () => nowMs(o);
  const log = o.log ?? null;
  const env = ctx.env ?? {};
  const spendStore = ctx.spendStore ?? spendStoreOf(store);
  const providerFetch = createProviderFetch({ config, fetchImpl: o.fetchImpl });
  // The ceiling's settings as last written; a console write replaces them here.
  const spendConfig = Object.create(config);
  const prices = createPrices({ fetch: (u, i) => providerFetch('price-list', u, i), config, store: spendStore, now });
  const meter = createMeter({ store: spendStore, prices, config: spendConfig, now, log, tryInstalled: () => Boolean(/** @type {any} */ (ctx).tryFeature) });
  const llm = createLlm({ plan: planLlm(config, rawText(env, 'LLM_PROVIDER') || null), fetch: (u, i) => providerFetch('llm', u, i), meter, now, log });
  const settingsFile = createSettingsFile(settingsFilePath(config));
  return {
    now,
    startedAt: now(),
    env,
    processEnv: ctx.processEnv ?? env,
    spendStore,
    spendConfig,
    prices,
    meter,
    llm,
    breaker: createBreaker(now, log),
    turnstileFetch: (u, i) => providerFetch('turnstile', u, i),
    settingsFile,
    publicUrl: createPublicUrl({ env, settingsFile, store, onChange: (origin) => { if (ctx.serverAddress) ctx.serverAddress.stored = origin; } }),
    restart: createRestart({ exit: o.exit }),
  };
}

/** @typedef {ReturnType<typeof createServices>} Services */

/**
 * The services of this server: ctx.services when server.js has built them,
 * otherwise built once here and kept on ctx.
 * @returns {Services}
 */
export function servicesOf(ctx) {
  if (!ctx.services) ctx.services = createServices(ctx);
  return ctx.services;
}

/**
 * Start-up work after the store is open (step 4 onwards): the ceiling in the
 * settings file against the console's and the saved Server
 * Address. The AI provider names are reconciled before the services are built
 * (llm-env.js reconcileLlmEnv), because the plan is made from them.
 * @param {Services} sv
 */
export async function startServices(sv) {
  const outcome = await reconcileSpendLimit(sv.spendConfig, sv.spendStore);
  await sv.publicUrl.load();
  return { spendLimit: outcome };
}
