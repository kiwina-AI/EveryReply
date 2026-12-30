// Postgres store: administrators, API keys, settings, secrets, quotas, usage,
// blocked domains and the try log.
import {
  normId, canonEmail, isQuotaKey, money, count, settingText, toMs, TRY_LOG_KINDS, TOUCH_INTERVAL_MS,
  callsDelta,
} from '../../../core/src/store-rules.js';
import {
  adminRow, apiKeyRow, apiKeyListRow, quotaRow, usageRow, blockedRow, tryLogRow, settingsObject,
} from '../../../core/src/store-rows.js';

const ADMIN = 'id, email, password_hash, sso_provider, sso_subject, session_epoch, created_at, last_login_at';
const KEY = 'prefix, name, key_hash, scope, created_at, last_used_at, revoked_at';
const USAGE = 'cost, tokens_in, tokens_out, calls';
const PRUNABLE = `period ~ '^[0-9]{4}-[0-9]{2}(-[0-9]{2})?$'`;
const UNIQUE_VIOLATION = '23505';
const str = (v) => typeof v === 'string';

/** @type {Record<string, (this: any, ...a: any[]) => any>} */
export const systemMethods = {
  async countAdmins() {
    return (await this._q('SELECT count(*)::int AS n FROM admin_users')).rows[0].n;
  },

  async listAdmins() {
    return (await this._q(`SELECT ${ADMIN} FROM admin_users ORDER BY created_at, id`)).rows.map(adminRow);
  },

  async getAdmin(id) {
    const key = normId(id);
    if (!key) return null;
    const r = await this._q(`SELECT ${ADMIN} FROM admin_users WHERE id = $1`, [key]);
    return r.rowCount ? adminRow(r.rows[0]) : null;
  },

  async getAdminByEmail(email) {
    const e = canonEmail(email);
    if (!e) return null;
    const r = await this._q(`SELECT ${ADMIN} FROM admin_users WHERE email = $1`, [e]);
    return r.rowCount ? adminRow(r.rows[0]) : null;
  },

  async getAdminBySso(provider, subject) {
    if (!str(provider) || !str(subject)) return null;
    const r = await this._q(`SELECT ${ADMIN} FROM admin_users WHERE sso_provider = $1 AND sso_subject = $2`, [provider, subject]);
    return r.rowCount ? adminRow(r.rows[0]) : null;
  },

  async claimSetup(claim, f) {
    const email = canonEmail(f.email);
    if (!email) throw new TypeError('claimSetup: email is required');
    return this._tx(async (c) => {
      const s = await c.query(`SELECT value FROM server_secrets WHERE name = 'setup_token' FOR UPDATE`);
      if (!s.rowCount || s.rows[0].value !== claim.secret || !(claim.expires > this._now())) return { ok: false, code: 'closed' };
      const n = await c.query('SELECT count(*)::int AS n FROM admin_users');
      if (n.rows[0].n > 0) return { ok: false, code: 'closed' };
      await c.query(`DELETE FROM server_secrets WHERE name = 'setup_token' AND value = $1`, [claim.secret]);
      const r = await c.query(
        `INSERT INTO admin_users (email, password_hash, sso_provider, sso_subject, session_epoch, created_at)
         VALUES ($1, $2, $3, $4, 1, $5) RETURNING ${ADMIN}`,
        [email, f.password_hash ?? null, f.sso_provider ?? null, f.sso_provider ? f.sso_subject ?? null : null, this._stamp()]);
      return { ok: true, row: adminRow(r.rows[0]) };
    });
  },

  async setAdminPassword(id, hash) {
    const key = normId(id);
    if (!key) return null;
    const r = await this._q(
      `UPDATE admin_users SET password_hash = $2, session_epoch = session_epoch + 1 WHERE id = $1 RETURNING ${ADMIN}`, [key, hash]);
    return r.rowCount ? adminRow(r.rows[0]) : null;
  },

  async bumpSessionEpoch(id) {
    const key = normId(id);
    if (!key) return null;
    const r = await this._q(`UPDATE admin_users SET session_epoch = session_epoch + 1 WHERE id = $1 RETURNING ${ADMIN}`, [key]);
    return r.rowCount ? adminRow(r.rows[0]) : null;
  },

  async linkAdminSso(id, provider, subject) {
    const key = normId(id);
    if (!key) return { ok: false, code: 'not_found' };
    try {
      const r = await this._q(
        `UPDATE admin_users SET sso_provider = $2, sso_subject = $3 WHERE id = $1 RETURNING ${ADMIN}`, [key, provider, subject]);
      return r.rowCount ? { ok: true, row: adminRow(r.rows[0]) } : { ok: false, code: 'not_found' };
    } catch (err) {
      if (/** @type {any} */ (err).code === UNIQUE_VIOLATION) return { ok: false, code: 'conflict' };
      throw err;
    }
  },

  async unlinkAdminSso(id) {
    const key = normId(id);
    if (!key) return null;
    return this._tx(async (c) => {
      const r = await c.query(`SELECT ${ADMIN} FROM admin_users WHERE id = $1 FOR UPDATE`, [key]);
      if (!r.rowCount) return null;
      await c.query('UPDATE admin_users SET sso_provider = NULL, sso_subject = NULL WHERE id = $1', [key]);
      return adminRow(r.rows[0]);
    });
  },

  async touchAdminLogin(id) {
    const key = normId(id);
    if (!key) return null;
    const r = await this._q(`UPDATE admin_users SET last_login_at = $2 WHERE id = $1 RETURNING ${ADMIN}`, [key, this._stamp()]);
    return r.rowCount ? adminRow(r.rows[0]) : null;
  },

  async deleteAllAdmins() { return (await this._q('DELETE FROM admin_users')).rowCount; },

  async createApiKey(f) {
    const r = await this._q(
      `INSERT INTO api_keys (prefix, name, key_hash, scope, created_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (prefix) DO NOTHING RETURNING ${KEY}`,
      [f.prefix, f.name, f.key_hash, f.scope === 'read' ? 'read' : 'full', this._stamp()]);
    return r.rowCount ? { ok: true, row: apiKeyListRow(r.rows[0]) } : { ok: false, code: 'exists' };
  },

  async getApiKey(prefix) {
    if (!str(prefix)) return null;
    const r = await this._q(`SELECT ${KEY} FROM api_keys WHERE prefix = $1`, [prefix]);
    return r.rowCount ? apiKeyRow(r.rows[0]) : null;
  },

  async listApiKeys() {
    return (await this._q(`SELECT ${KEY} FROM api_keys ORDER BY created_at DESC, prefix DESC`)).rows.map(apiKeyListRow);
  },

  async touchApiKey(prefix) {
    if (!str(prefix)) return false;
    const now = new Date(this._now());
    const r = await this._q(
      `UPDATE api_keys SET last_used_at = $2 WHERE prefix = $1
         AND (last_used_at IS NULL OR last_used_at <= $2::timestamptz - make_interval(secs => $3))`,
      [prefix, now, TOUCH_INTERVAL_MS / 1000]);
    return r.rowCount > 0;
  },

  async revokeApiKey(prefix) {
    if (!str(prefix)) return false;
    const r = await this._q('UPDATE api_keys SET revoked_at = $2 WHERE prefix = $1 AND revoked_at IS NULL', [prefix, this._stamp()]);
    return r.rowCount > 0;
  },

  async getSettings() {
    // One read; the move of a legacy secret runs only when one is found.
    const rows = (await this._q('SELECT name, value FROM server_settings ORDER BY name')).rows;
    if (!rows.some((x) => x.name === 'turnstile_secret')) return settingsObject(rows.map((x) => [x.name, x.value]));
    const moved = await this._tx(async (c) => {
      const r = await c.query(`DELETE FROM server_settings WHERE name = 'turnstile_secret' RETURNING value`);
      if (r.rowCount) {
        await c.query(`INSERT INTO server_secrets (name, value, created_at) VALUES ('turnstile_secret', $1, $2)
                       ON CONFLICT (name) DO NOTHING`, [r.rows[0].value, this._stamp()]);
      }
      return (await c.query('SELECT name, value FROM server_settings ORDER BY name')).rows;
    });
    return settingsObject(moved.map((x) => [x.name, x.value]));
  },

  async patchSettings(patch) {
    const entries = Object.entries(patch);
    for (const [k, v] of entries) {
      if (v !== null && settingText(v) === null) throw new TypeError(`patchSettings: ${k} is not text, number or boolean`);
    }
    const rows = await this._tx(async (c) => {
      for (const [k, v] of entries) {
        if (v === null) await c.query('DELETE FROM server_settings WHERE name = $1', [k]);
        else await c.query(`INSERT INTO server_settings (name, value, created_at) VALUES ($1, $2, $3)
                            ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value`, [k, settingText(v), this._stamp()]);
      }
      return (await c.query('SELECT name, value FROM server_settings ORDER BY name')).rows;
    });
    return settingsObject(rows.map((x) => [x.name, x.value]));
  },

  async getSecret(name) {
    if (!str(name)) return null;
    const r = await this._q('SELECT value FROM server_secrets WHERE name = $1', [name]);
    return r.rowCount ? r.rows[0].value : null;
  },

  async setSecret(name, value) {
    if (!str(name) || !str(value)) throw new TypeError('setSecret: text name and value');
    await this._q(`INSERT INTO server_secrets (name, value, created_at) VALUES ($1, $2, $3)
                   ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value`, [name, value, this._stamp()]);
  },

  async deleteSecret(name) {
    if (!str(name)) return false;
    return (await this._q('DELETE FROM server_secrets WHERE name = $1', [name])).rowCount > 0;
  },

  async getOrCreateSecret(name, generate) {
    const have = await this.getSecret(name);
    if (have !== null) return have;
    const value = await generate();
    await this._q(`INSERT INTO server_secrets (name, value, created_at) VALUES ($1, $2, $3) ON CONFLICT (name) DO NOTHING`,
      [name, value, this._stamp()]);
    return this.getSecret(name);
  },

  async getQuota(key) {
    if (!isQuotaKey(key)) return null;
    const r = await this._q('SELECT amount, window_kind, currency FROM spend_quotas WHERE key = $1', [key]);
    return r.rowCount ? quotaRow(r.rows[0]) : null;
  },

  async setQuota(key, q) {
    if (!isQuotaKey(key)) return false;
    if (q === null) await this._q('DELETE FROM spend_quotas WHERE key = $1', [key]);
    else {
      await this._q(`INSERT INTO spend_quotas (key, amount, window_kind, currency, updated_at) VALUES ($1, $2, $3, $4, $5)
                     ON CONFLICT (key) DO UPDATE SET amount = EXCLUDED.amount, window_kind = EXCLUDED.window_kind,
                       currency = EXCLUDED.currency, updated_at = EXCLUDED.updated_at`,
        [key, money(q.amount), q.window === 'month' ? 'month' : 'day', q.currency, this._stamp()]);
    }
    return true;
  },

  async listQuotas() {
    const out = Object.create(null);
    for (const r of (await this._q('SELECT key, amount, window_kind, currency FROM spend_quotas ORDER BY key')).rows) {
      if (isQuotaKey(r.key)) out[r.key] = quotaRow(r);
    }
    return out;
  },

  async addUsage(key, period, d) {
    const r = await this._q(
      `INSERT INTO spend_usage (key, period, cost, tokens_in, tokens_out, calls) VALUES ($1, $2, GREATEST(0, $3::numeric), $4, $5, GREATEST(0, $6::integer))
       ON CONFLICT (key, period) DO UPDATE SET cost = GREATEST(0, spend_usage.cost + $3::numeric),
         tokens_in = spend_usage.tokens_in + EXCLUDED.tokens_in, tokens_out = spend_usage.tokens_out + EXCLUDED.tokens_out,
         calls = GREATEST(0, spend_usage.calls + $6::integer)
       RETURNING ${USAGE}`, [key, period, money(d.cost), count(d.in), count(d.out), callsDelta(d.calls)]);
    return usageRow(r.rows[0]);
  },

  async getUsage(key, period) {
    const r = await this._q(`SELECT ${USAGE} FROM spend_usage WHERE key = $1 AND period = $2`, [key, period]);
    return usageRow(r.rows[0] ?? null);
  },

  async listUsage(key) {
    const r = await this._q(`SELECT period, ${USAGE} FROM spend_usage WHERE key = $1 ORDER BY period COLLATE "C"`, [key]);
    return r.rows.map((x) => ({ period: x.period, ...usageRow(x) }));
  },

  async pruneUsage(prefix, before) {
    if (!str(prefix) || !str(before)) return 0;
    return (await this._q(
      `DELETE FROM spend_usage WHERE left(key, length($1)) = $1 AND ${PRUNABLE} AND period COLLATE "C" < $2 COLLATE "C"`,
      [prefix, before])).rowCount;
  },

  async deleteUsageKey(key) { return (await this._q('DELETE FROM spend_usage WHERE key = $1', [key])).rowCount; },

  async deleteUsagePrefix(prefix) {
    if (!str(prefix)) return 0;
    return (await this._q('DELETE FROM spend_usage WHERE left(key, length($1)) = $1', [prefix])).rowCount;
  },

  async clearUsage(key, period) {
    return (await this._q('DELETE FROM spend_usage WHERE key = $1 AND period = $2', [key, period])).rowCount > 0;
  },

  async blockDomain(domain, reason = 'takedown') {
    await this._q('INSERT INTO blocked_domains (domain, reason, created_at) VALUES ($1, $2, $3) ON CONFLICT (domain) DO NOTHING',
      [domain, reason, this._stamp()]);
    const r = await this._q('SELECT domain, reason, created_at FROM blocked_domains WHERE domain = $1', [domain]);
    return blockedRow(r.rows[0]);
  },

  async isBlocked(domain) {
    if (!str(domain)) return false;
    return (await this._q('SELECT 1 FROM blocked_domains WHERE domain = $1', [domain])).rowCount > 0;
  },

  async listBlockedDomains() {
    const r = await this._q('SELECT domain, reason, created_at FROM blocked_domains ORDER BY created_at, domain COLLATE "C"');
    return r.rows.map(blockedRow);
  },

  async unblockDomain(domain) {
    if (!str(domain)) return false;
    return (await this._q('DELETE FROM blocked_domains WHERE domain = $1', [domain])).rowCount > 0;
  },

  async addTryLog(f) {
    if (!TRY_LOG_KINDS.includes(f.kind)) throw new TypeError('addTryLog: kind must be view, build or question');
    const r = await this._q(
      `INSERT INTO try_log (created_at, kind, tenant_id, host, question, answer, code, cost)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [this._stamp(), f.kind, normId(f.tenant_id), f.host ?? null, f.question ?? null, f.answer ?? null,
        f.code ?? null, f.cost ?? null]);
    return tryLogRow(r.rows[0]);
  },

  async listTryLog(since) {
    const from = toMs(since);
    const r = await this._q('SELECT * FROM try_log WHERE ($1::timestamptz IS NULL OR created_at >= $1) ORDER BY created_at, id',
      [from === null ? null : new Date(from)]);
    return r.rows.map(tryLogRow);
  },

  async pruneTryLog(before) {
    const cut = toMs(before);
    if (cut === null) return 0;
    return (await this._q('DELETE FROM try_log WHERE created_at < $1', [new Date(cut)])).rowCount;
  },
};
