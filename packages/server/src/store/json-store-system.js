// JSON store: administrators, API keys, settings, secrets, quotas, usage,
// blocked domains and the try log. Every map is prototype-free.
import { newId } from '../../../core/src/ids.js';
import {
  normId, canonEmail, shouldTouch, isQuotaKey, periodPruned, money, count, settingText,
  toMs, TRY_LOG_KINDS,
  callsDelta,
} from '../../../core/src/store-rules.js';
import {
  adminRow, apiKeyRow, apiKeyListRow, quotaRow, usageRow, blockedRow, tryLogRow, settingsObject,
} from '../../../core/src/store-rows.js';

const own = (m, k) => typeof k === 'string' && Object.hasOwn(m, k);
const usageOut = (u) => usageRow(u && { cost: u.cost, tokens_in: u.in, tokens_out: u.out, calls: u.calls });

/** Byte-ordered string comparison, the order Postgres uses with COLLATE "C". */
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** @type {Record<string, (this: any, ...a: any[]) => any>} */
export const systemMethods = {
  _admin(id) {
    const key = normId(id);
    return key === null ? undefined : this._state.admins.find((a) => String(a?.id).toLowerCase() === key);
  },

  async countAdmins() { return this._state.admins.length; },
  async listAdmins() { return this._state.admins.map(adminRow); },
  async getAdmin(id) { const a = this._admin(id); return a ? adminRow(a) : null; },

  async getAdminByEmail(email) {
    const e = canonEmail(email);
    const a = e && this._state.admins.find((x) => canonEmail(x?.email) === e);
    return a ? adminRow(a) : null;
  },

  async getAdminBySso(provider, subject) {
    if (typeof provider !== 'string' || typeof subject !== 'string') return null;
    const a = this._state.admins.find((x) => x.sso_provider === provider && x.sso_subject === subject);
    return a ? adminRow(a) : null;
  },

  async claimSetup(claim, f) {
    const secrets = this._state.secrets;
    const stored = own(secrets, 'setup_token') ? secrets.setup_token : null;
    if (stored === null || stored !== claim.secret || !(claim.expires > this._now())) return { ok: false, code: 'closed' };
    if (this._state.admins.length > 0) return { ok: false, code: 'closed' };
    const email = canonEmail(f.email);
    if (!email) throw new TypeError('claimSetup: email is required');
    const now = this._nowIso();
    const a = { id: newId(), email, password_hash: f.password_hash ?? null,
      sso_provider: f.sso_provider ?? null, sso_subject: f.sso_provider ? f.sso_subject ?? null : null,
      session_epoch: 1, created_at: now, last_login_at: null };
    delete secrets.setup_token;
    this._state.admins.push(a);
    return this._done({ ok: true, row: adminRow(a) });
  },

  async setAdminPassword(id, hash) {
    const a = this._admin(id);
    if (!a) return null;
    a.password_hash = hash;
    a.session_epoch = (Number.isInteger(a.session_epoch) ? a.session_epoch : 1) + 1;
    return this._done(adminRow(a));
  },

  async bumpSessionEpoch(id) {
    const a = this._admin(id);
    if (!a) return null;
    a.session_epoch = (Number.isInteger(a.session_epoch) ? a.session_epoch : 1) + 1;
    return this._done(adminRow(a));
  },

  async linkAdminSso(id, provider, subject) {
    const a = this._admin(id);
    if (!a) return { ok: false, code: 'not_found' };
    if (this._state.admins.some((x) => x !== a && x.sso_provider === provider && x.sso_subject === subject)) {
      return { ok: false, code: 'conflict' };
    }
    a.sso_provider = provider;
    a.sso_subject = subject;
    return this._done({ ok: true, row: adminRow(a) });
  },

  async unlinkAdminSso(id) {
    const a = this._admin(id);
    if (!a) return null;
    const before = adminRow(a);
    a.sso_provider = null;
    a.sso_subject = null;
    return this._done(before);
  },

  async touchAdminLogin(id) {
    const a = this._admin(id);
    if (!a) return null;
    a.last_login_at = this._nowIso();
    return this._done(adminRow(a));
  },

  async deleteAllAdmins() {
    const n = this._state.admins.length;
    this._state.admins = [];
    if (n) await this._commit();
    return n;
  },

  _key(prefix) {
    return typeof prefix === 'string' ? this._state.api_keys.find((k) => k?.prefix === prefix) : undefined;
  },

  async createApiKey(f) {
    if (this._key(f.prefix)) return { ok: false, code: 'exists' };
    const k = { prefix: f.prefix, name: f.name, key_hash: f.key_hash, scope: f.scope === 'read' ? 'read' : 'full',
      created_at: this._nowIso(), last_used_at: null, revoked_at: null };
    this._state.api_keys.push(k);
    return this._done({ ok: true, row: apiKeyListRow(k) });
  },

  async getApiKey(prefix) { const k = this._key(prefix); return k ? apiKeyRow(k) : null; },

  async listApiKeys() {
    return this._state.api_keys.map((k, i) => ({ k, i, t: toMs(k.created_at) ?? 0 }))
      .sort((a, b) => b.t - a.t || b.i - a.i).map((x) => apiKeyListRow(x.k));
  },

  async touchApiKey(prefix) {
    const k = this._key(prefix);
    const now = this._now();
    if (!k || !shouldTouch(k.last_used_at, now)) return false;
    k.last_used_at = new Date(now).toISOString();
    return this._done(true);
  },

  async revokeApiKey(prefix) {
    const k = this._key(prefix);
    if (!k || k.revoked_at) return false;
    k.revoked_at = this._nowIso();
    return this._done(true);
  },

  async getSettings() {
    const s = this._state.settings;
    if (own(s, 'turnstile_secret')) {
      const v = settingText(s.turnstile_secret);
      if (v !== null && !own(this._state.secrets, 'turnstile_secret')) this._state.secrets.turnstile_secret = v;
      delete s.turnstile_secret;
      return this._done(settingsObject(Object.entries(s)));
    }
    return settingsObject(Object.entries(s));
  },

  async patchSettings(patch) {
    const entries = Object.entries(patch);
    for (const [k, v] of entries) {
      if (v !== null && settingText(v) === null) throw new TypeError(`patchSettings: ${k} is not text, number or boolean`);
    }
    const s = this._state.settings;
    for (const [k, v] of entries) {
      if (v === null) delete s[k];
      else s[k] = settingText(v);
    }
    const out = settingsObject(Object.entries(s));
    return entries.length ? this._done(out) : out;
  },

  async getSecret(name) {
    const s = this._state.secrets;
    return own(s, name) && typeof s[name] === 'string' ? s[name] : null;
  },

  async setSecret(name, value) {
    if (typeof name !== 'string' || typeof value !== 'string') throw new TypeError('setSecret: text name and value');
    this._state.secrets[name] = value;
    await this._commit();
  },

  async deleteSecret(name) {
    if (!own(this._state.secrets, name)) return false;
    delete this._state.secrets[name];
    return this._done(true);
  },

  async getOrCreateSecret(name, generate) {
    const have = await this.getSecret(name);
    if (have !== null) return have;
    const value = await generate();
    if (typeof value !== 'string') throw new TypeError('getOrCreateSecret: the generator must return text');
    const s = this._state.secrets;
    // Another creator won: its value is returned once it is durable, like a value created here.
    if (own(s, name)) return this._done(s[name]);
    s[name] = value;
    return this._done(value);
  },

  async getQuota(key) {
    const q = isQuotaKey(key) && own(this._state.quotas, key) ? this._state.quotas[key] : null;
    return q && typeof q === 'object' ? quotaRow({ ...q, window_kind: q.window }) : null;
  },

  async setQuota(key, q) {
    if (!isQuotaKey(key)) return false;
    if (q === null) delete this._state.quotas[key];
    else this._state.quotas[key] = { amount: money(q.amount), window: q.window === 'month' ? 'month' : 'day', currency: q.currency };
    return this._done(true);
  },

  async listQuotas() {
    const out = Object.create(null);
    for (const k of Object.keys(this._state.quotas)) {
      const q = this._state.quotas[k];
      if (isQuotaKey(k) && q && typeof q === 'object') out[k] = quotaRow({ ...q, window_kind: q.window });
    }
    return out;
  },

  async addUsage(key, period, d) {
    const u = this._state.usage;
    if (!own(u, key)) u[key] = Object.create(null);
    const prev = own(u[key], period) ? u[key][period] : {};
    const next = { cost: Math.max(0, money(money(prev.cost) + money(d.cost))), in: count(prev.in) + count(d.in),
      out: count(prev.out) + count(d.out), calls: Math.max(0, count(prev.calls) + callsDelta(d.calls)) };
    u[key][period] = next;
    return this._done(usageOut(next));
  },

  async getUsage(key, period) {
    const u = this._state.usage;
    return usageOut(own(u, key) && own(u[key], period) ? u[key][period] : null);
  },

  async listUsage(key) {
    const u = this._state.usage;
    if (!own(u, key)) return [];
    return Object.keys(u[key]).sort(byText).map((period) => ({ period, ...usageOut(u[key][period]) }));
  },

  _dropUsage(test) {
    const u = this._state.usage;
    let n = 0;
    for (const key of Object.keys(u)) {
      for (const period of Object.keys(u[key])) if (test(key, period)) { delete u[key][period]; n++; }
      if (Object.keys(u[key]).length === 0) delete u[key];
    }
    return n;
  },

  async pruneUsage(prefix, before) {
    const n = this._dropUsage((k, p) => k.startsWith(prefix) && periodPruned(p, before));
    if (n) await this._commit();
    return n;
  },

  async deleteUsageKey(key) {
    const n = this._dropUsage((k) => k === key);
    if (n) await this._commit();
    return n;
  },

  async deleteUsagePrefix(prefix) {
    const n = this._dropUsage((k) => k.startsWith(prefix));
    if (n) await this._commit();
    return n;
  },

  async clearUsage(key, period) {
    const n = this._dropUsage((k, p) => k === key && p === period);
    if (n) await this._commit();
    return n > 0;
  },

  async blockDomain(domain, reason = 'takedown') {
    const b = this._state.blocked_domains;
    if (!own(b, domain)) {
      b[domain] = { reason, created_at: this._nowIso() };
      return this._done(blockedRow({ domain, ...b[domain] }));
    }
    return blockedRow({ domain, ...b[domain] });
  },

  async isBlocked(domain) { return own(this._state.blocked_domains, domain); },

  async listBlockedDomains() {
    const b = this._state.blocked_domains;
    return Object.keys(b).map((d) => blockedRow({ domain: d, ...b[d] }))
      .sort((x, y) => (toMs(x.created_at) ?? 0) - (toMs(y.created_at) ?? 0) || byText(x.domain, y.domain));
  },

  async unblockDomain(domain) {
    if (!own(this._state.blocked_domains, domain)) return false;
    delete this._state.blocked_domains[domain];
    return this._done(true);
  },

  async addTryLog(r) {
    if (!TRY_LOG_KINDS.includes(r.kind)) throw new TypeError('addTryLog: kind must be view, build or question');
    const row = { id: newId(), created_at: this._nowIso(), kind: r.kind, tenant_id: normId(r.tenant_id),
      host: r.host ?? null, question: r.question ?? null, answer: r.answer ?? null, code: r.code ?? null,
      cost: r.cost ?? null };
    if (!Array.isArray(this._state.try_log)) this._state.try_log = [];
    this._state.try_log.push(row);
    return this._done(tryLogRow(row));
  },

  async listTryLog(since) {
    const from = toMs(since) ?? -Infinity;
    const rows = Array.isArray(this._state.try_log) ? this._state.try_log : [];
    return rows.map((r, i) => ({ r, i, t: toMs(r?.created_at) ?? -Infinity }))
      .filter((x) => x.t >= from).sort((a, b) => a.t - b.t || a.i - b.i).map((x) => tryLogRow(x.r));
  },

  async pruneTryLog(before) {
    const cut = toMs(before);
    const rows = Array.isArray(this._state.try_log) ? this._state.try_log : [];
    if (cut === null) return 0;
    const kept = rows.filter((r) => !((toMs(r?.created_at) ?? -Infinity) < cut));
    const n = rows.length - kept.length;
    if (n) { this._state.try_log = kept; await this._commit(); }
    return n;
  },
};
