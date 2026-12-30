// Visitor verification settings: read, change, test against Cloudflare, and
// clear a recorded fault. Changes take a signed-in person only; a key value is
// never returned or logged.
import { t } from '../../../core/src/strings.js';
import { verifyTurnstile } from '../../../core/src/turnstile-verify.js';
import { dayPeriod } from '../../../core/src/spend-store.js';
import { clientIp, requestHost } from '../http/client.js';
import { servicesOf } from '../services/index.js';
import { bodyObject, checkTypes } from '../services/request-shape.js';
import { turnstileView, faultOf, cleanCode, cleanToken, SECRET_NAME, COUNTERS, FAULT_FIELDS } from '../services/turnstile-state.js';
import { createHash } from 'node:crypto';
import { cutText } from '../../../core/src/cut.js';
import { faultCause, faultSentence } from '../../../core/src/turnstile-fault.js';

const PROBE_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

/**
 * Validate a PUT body completely; absent fields are untouched.
 * @returns {{ok:boolean, field?:string, error?:string, siteKey?:string, secret?:string|null, ttl?:number, enabled?:boolean}}
 */
function readChange(b) {
  const out = { siteKey: /** @type {string|undefined} */ (undefined), secret: /** @type {string|null|undefined} */ (undefined), ttl: /** @type {number|undefined} */ (undefined), enabled: /** @type {boolean|undefined} */ (undefined) };
  const bad = (field, key) => ({ ok: false, field, error: t(key) });
  if (typeof b.site_key === 'string') {
    const v = b.site_key.trim();
    if (/\s/.test(v)) return bad('site_key', 'api.error.turnstile.site-key-spaces');
    out.siteKey = cutText(v, 120);
  }
  if (b.secret === null) out.secret = null;
  else if (typeof b.secret === 'string' && b.secret.trim() !== '') {
    const v = b.secret.trim();
    if (/\s/.test(v)) return bad('secret', 'api.error.turnstile.secret-spaces');
    out.secret = cutText(v, 200);
  }
  if (Object.prototype.hasOwnProperty.call(b, 'ttl_minutes')) {
    const v = b.ttl_minutes;
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > 1440) return bad('ttl_minutes', 'api.error.turnstile.ttl-invalid');
    out.ttl = n;
  }
  if (Object.prototype.hasOwnProperty.call(b, 'enabled')) out.enabled = b.enabled === true;
  return { ok: true, ...out };
}

/**
 * Validate the draft keys a test may carry; absent or empty means the saved key.
 * @returns {{ok: boolean, field?: string, error?: string, siteKey?: string, secret?: string}}
 */
function readDraft(b) {
  /** @type {{ok: boolean, field?: string, error?: string, siteKey?: string, secret?: string}} */
  const out = { ok: true };
  /** @type {Array<[string, 'siteKey'|'secret', number, string]>} */
  const fields = [['site_key', 'siteKey', 120, 'api.error.turnstile.site-key-spaces'], ['secret', 'secret', 200, 'api.error.turnstile.secret-spaces']];
  for (const [field, name, max, key] of fields) {
    const v = typeof b[field] === 'string' ? b[field].trim() : '';
    if (!v) continue;
    if (/\s/.test(v)) return { ok: false, field, error: t(key) };
    out[name] = cutText(v, max);
  }
  return out;
}

/** The keys a test last passed with, kept for ten minutes: Apply after Test only needs no second challenge. */
function testedKeys() {
  const KEEP_MS = 10 * 60 * 1000;
  let held = null;
  const print = (k) => createHash('sha256').update(`${k.siteKey}\n${k.secret}`).digest('hex');
  return {
    remember(k, now) { held = { print: print(k), at: now }; },
    matches(k, now) { return Boolean(held && held.print === print(k) && now - held.at <= KEEP_MS); },
    forget() { held = null; },
  };
}

export function routes(ctx) {
  const store = ctx.store;
  const view = () => { const sv = servicesOf(ctx); return turnstileView(store, sv.breaker, sv.now()); };
  const tested = testedKeys();

  /** Stores keys a test has just proved, optionally switching verification on. */
  async function commit(keys, saved, enable) {
    const sv = servicesOf(ctx);
    tested.forget();
    const changed = keys.siteKey !== saved.siteKey || keys.secret !== saved.secret;
    if (keys.secret !== saved.secret) await store.setSecret(SECRET_NAME, keys.secret);
    await store.patchSettings({
      turnstile_site_key: keys.siteKey, turnstile_proved_at: String(sv.now()),
      ...Object.fromEntries(FAULT_FIELDS.map((f) => [f, null])),
      ...(changed ? { turnstile_muted_fault: null } : {}),
      ...(enable ? { turnstile_enabled: 'true' } : {}),
    });
    return view();
  }

  return [
    { method: 'GET', url: '/api/turnstile', access: 'auth', handler: async () => view() },
    {
      method: 'PUT', url: '/api/turnstile', access: 'auth', adminOnly: { key: 'api.error.turnstile.change-admin-only' },
      handler: async (req, reply) => {
        const b = checkTypes(bodyObject(req), { site_key: 'string', secret: 'string|null', enabled: 'boolean' });
        const c = readChange(b);
        if (!c.ok) return reply.code(400).send({ error: c.error, field: c.field });
        const s = await store.getSettings();
        const oldSecret = await store.getSecret(SECRET_NAME);
        const siteKey = c.siteKey ?? s.turnstile_site_key ?? '';
        const secret = c.secret === undefined ? oldSecret : c.secret;
        if (c.enabled === true && (!siteKey || !secret)) {
          return reply.code(400).send({ error: t('api.error.turnstile.keys-required'), field: siteKey ? 'secret' : 'site_key' });
        }
        /** @type {Record<string, string|null>} */
        const patch = {};
        if (c.siteKey !== undefined) patch.turnstile_site_key = c.siteKey === '' ? null : c.siteKey;
        if (c.ttl !== undefined) patch.turnstile_ttl_minutes = String(c.ttl);
        if (c.enabled !== undefined) patch.turnstile_enabled = c.enabled ? 'true' : 'false';
        const keyChanged = (c.siteKey !== undefined && c.siteKey !== (s.turnstile_site_key ?? '')) || (c.secret !== undefined && c.secret !== oldSecret);
        if (keyChanged) Object.assign(patch, { turnstile_proved_at: null, turnstile_muted_fault: null });
        if (c.secret === null) await store.deleteSecret(SECRET_NAME);
        else if (c.secret !== undefined) await store.setSecret(SECRET_NAME, c.secret);
        if (Object.keys(patch).length) await store.patchSettings(patch);
        const after = await view();
        req.log.info({ by: req.erCaller.email, enabled: after.enabled, site_key_set: after.site_key !== '', secret_set: after.secret_set, ttl_minutes: after.ttl_minutes }, 'turnstile settings changed');
        return after;
      },
    },
    {
      method: 'POST', url: '/api/turnstile/test', access: 'auth', adminOnly: { key: 'api.error.turnstile.test-admin-only' },
      handler: async (req, reply) => {
        const sv = servicesOf(ctx);
        const b = checkTypes(bodyObject(req), { site_key: 'string', secret: 'string', apply: 'boolean', enable: 'boolean' });
        const draft = readDraft(b);
        if (!draft.ok) return reply.code(400).send({ ok: false, error: draft.error, field: draft.field });
        const s = await store.getSettings();
        const saved = { siteKey: s.turnstile_site_key ?? '', secret: (await store.getSecret(SECRET_NAME)) ?? '' };
        const keys = { siteKey: draft.siteKey ?? saved.siteKey, secret: draft.secret ?? saved.secret };
        if (!keys.siteKey || !keys.secret) return reply.code(400).send({ ok: false, error: t('api.error.turnstile.test-keys-missing') });
        const isDraft = keys.siteKey !== saved.siteKey || keys.secret !== saved.secret;
        const apply = b.apply === true, enable = b.enable === true;
        const token = cleanToken(b.token);
        // Keys a test passed within the last minutes are applied without a second challenge.
        if (!token && apply && tested.matches(keys, sv.now())) return { ok: true, ...(await commit(keys, saved, enable)) };
        const result = await verifyTurnstile({ fetch: sv.turnstileFetch, secret: keys.secret, token: token || PROBE_TOKEN, remoteip: clientIp(req) || null });
        sv.breaker.record(result);
        if (!result.reachable) return { ok: false, error: t('api.turnstile.test.unreachable') };
        if (result.codes.some((x) => x === 'invalid-input-secret' || /^http-4\d\d$/.test(x))) return { ok: false, error: t('api.turnstile.test.bad-secret'), refused: 'secret-key' };
        if (token && result.outcome === 'genuine') {
          if (apply || enable) return { ok: true, ...(await commit(keys, saved, enable)) };
          if (isDraft) { tested.remember(keys, sv.now()); return { ok: true, ...(await view()) }; }
          await store.patchSettings({ turnstile_proved_at: String(sv.now()), ...Object.fromEntries(FAULT_FIELDS.map((f) => [f, null])) });
          return { ok: true, ...(await view()) };
        }
        if (token) return { ok: false, error: t('api.turnstile.test.rejected', { codes: result.codes.join(',') }) };
        const code = cleanCode(b.error_code);
        // A code that names its own cause is answered with that cause; the domain list is named only for a code that names it or none.
        if (code && code !== '110200' && code !== 'unavailable' && faultCause(code) !== 'other') return { ok: false, error: faultSentence({ code }, t) };
        return { ok: false, error: t('api.turnstile.test.challenge-failed', { code: code ? ` (${code})` : '', host: requestHost(req).replace(/:\d+$/, '') }) };
      },
    },
    {
      method: 'DELETE', url: '/api/turnstile/fault', access: 'auth', adminOnly: { key: 'api.error.turnstile.fault-admin-only' },
      handler: async (req) => {
        const sv = servicesOf(ctx);
        const today = dayPeriod(sv.now());
        for (const k of COUNTERS) await store.clearUsage(k, today);
        const fault = faultOf(await store.getSettings());
        await store.patchSettings({
          ...Object.fromEntries(FAULT_FIELDS.map((f) => [f, null])), turnstile_last_pass_at: null, turnstile_fault_seen: null,
          turnstile_muted_fault: fault ? `${fault.code}|${fault.host}` : null,
        });
        req.log.info({ by: req.erCaller.email, cleared: Boolean(fault) }, 'turnstile fault cleared');
        return view();
      },
    },
  ];
}
