import { settingText } from '../src/store-rules.js';
// Shared fakes for the model, meter, price and admission tests: an in-memory
// store implementing the SpendStore interface, a fetch stub, and credential
// specimens of every vendor shape built at run time (never written as literals).
import { createPrices } from '../src/prices.js';
import { createMeter } from '../src/meter.js';

/** In-memory SpendStore; every operation is serialised like a database row lock. */
export function makeStore(initial = {}) {
  const usage = new Map();
  const quotas = new Map(Object.entries(initial.quotas ?? {}));
  const settings = new Map(Object.entries(initial.settings ?? {}));
  const secrets = new Map(Object.entries(initial.secrets ?? {}));
  let chain = Promise.resolve();
  const serial = (fn) => { const p = chain.then(fn); chain = p.catch(() => { /* the caller sees the rejection */ }); return p; };
  const k = (key, period) => `${key}\u0000${period}`;
  return {
    usage, quotas, settings, secrets,
    usageAdd: (key, period, d) => serial(async () => {
      const r = usage.get(k(key, period)) ?? { cost: 0, in: 0, out: 0, calls: 0 };
      const next = {
        cost: Math.max(0, r.cost + (d.cost ?? 0)), in: Math.max(0, r.in + (d.in ?? 0)),
        out: Math.max(0, r.out + (d.out ?? 0)), calls: Math.max(0, r.calls + (d.calls ?? 0)),
      };
      usage.set(k(key, period), next);
      return { ...next };
    }),
    usageGet: async (key, period) => { const r = usage.get(k(key, period)); return r ? { ...r } : null; },
    quotaGet: async (key) => quotas.get(key) ?? null,
    quotaSet: async (key, v) => { if (v === null) quotas.delete(key); else quotas.set(key, { ...v, updatedAt: new Date().toISOString() }); },
    settingGet: async (name) => settings.get(name),
    settingSet: async (name, v) => {
      if (v === null) { settings.delete(name); return; }
      const text = settingText(v);
      if (text === null) throw new TypeError(`setting ${name}: only text, numbers and booleans are stored`);
      settings.set(name, text);
    },
    secretGet: async (name) => secrets.get(name) ?? null,
    secretGetOrCreate: async (name, make) => { if (!secrets.has(name)) secrets.set(name, make()); return secrets.get(name); },
    /** Sum of a usage row for a key in any period. */
    row(key) {
      for (const [kk, v] of usage) if (kk.startsWith(`${key}\u0000`)) return v;
      return null;
    },
  };
}

/** A Response-like reply. */
export function reply(status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, { status, headers: { 'content-type': 'application/json', ...headers } });
}

/**
 * A fetch stub: handler(url, init, n) returns a Response or throws. Calls are recorded.
 * @param {(url:string, init:any, n:number) => any} handler
 */
export function stubFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init, body: typeof init?.body === 'string' ? safeJson(init.body) : null });
    if (init?.signal?.aborted) throw init.signal.reason ?? new DOMException('aborted', 'AbortError');
    return handler(String(url), init, calls.length);
  };
  fn.calls = calls;
  return fn;
}

function safeJson(s) { try { return JSON.parse(s); } catch { return s; } }

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
/** @param {number} n @param {string} [alphabet] */
export function rand(n, alphabet = ALNUM) {
  let s = '';
  for (let i = 0; i < n; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return s;
}

/** One key specimen per vendor shape, assembled from parts at run time. */
export function specimens() {
  const dash = '-', us = '_';
  const upper = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  return {
    openai: ['s', 'k', dash, rand(48)].join(''),
    openaiProject: ['s', 'k', dash, 'pr', 'oj', dash, rand(40), us, rand(40)].join(''),
    anthropic: ['s', 'k', dash, 'an', 't', dash, 'api', '03', dash, rand(80), dash, rand(6)].join(''),
    github: ['gh', 'p', us, rand(36)].join(''),
    githubFine: ['git', 'hub', us, 'pat', us, rand(22), us, rand(59)].join(''),
    slack: ['xo', 'xb', dash, rand(12, '0123456789'), dash, rand(13, '0123456789'), dash, rand(24)].join(''),
    awsId: ['AK', 'IA', rand(16, upper)].join(''),
    awsSecret: rand(40, ALNUM + '/+'),
    cloudflare: rand(40, ALNUM + '_-'),
    bearer: ['Bea', 'rer ', rand(32)].join(''),
    erKey: ['e', 'r', us, rand(12, '0123456789abcdef'), us, rand(43, ALNUM + '_-')].join(''),
  };
}

/** The secret part of a specimen (for a bearer value, the token after the word). */
export function secretPart(s) { return s.startsWith('Bea') ? s.split(' ')[1] : s; }

export const BASE_CONFIG = Object.freeze({
  LLM_PROVIDER: 'openai', LLM_MODEL: 'gpt-test', LLM_API_KEY: 'primary-key-value', LLM_BASE_URL: null,
  CF_ACCOUNT_ID: null, CF_API_TOKEN: null,
  LLM_FALLBACK_PROVIDER: null, LLM_FALLBACK_MODEL: null, LLM_FALLBACK_API_KEY: null,
  LLM_FALLBACK_BASE_URL: null, LLM_FALLBACK_CF_ACCOUNT_ID: null,
  SPEND_LIMIT: null, SPEND_LIMIT_WINDOW: 'day', SPEND_LIMIT_CURRENCY: 'USD',
  PRICE_PER_M_INPUT: null, PRICE_PER_M_OUTPUT: null, PRICE_CURRENCY: 'USD',
  PRICE_SOURCE_URL: 'https://prices.example.com/list.json', PRICE_TTL_MS: 43_200_000,
  DEMO_SPEND_LIMIT: null, DEMO_SPEND_CURRENCY: null,
});

/** @param {Partial<typeof BASE_CONFIG>} over */
export function cfg(over = {}) { return Object.freeze({ ...BASE_CONFIG, ...over }); }

/** A meter over a fake store with a fixed price list. */
export function makeMeter({ config = cfg(), store = makeStore(), list = {}, now = () => Date.UTC(2026, 11, 1, 12), listFails = false } = {}) {
  const priceFetch = stubFetch(() => (listFails ? reply(503, 'down') : reply(200, list)));
  const prices = createPrices({ fetch: priceFetch, config, store, now });
  const meter = createMeter({ store, prices, config, now, tryInstalled: () => true });
  return { meter, prices, store, priceFetch, config, now };
}
