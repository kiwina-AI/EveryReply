// The Postgres store: one pool, one transaction per compound change. Sites and
// their deletion live here; curated answers, documents and turns in
// pg-store-content.js; the rest in pg-store-system.js.
import pg from 'pg';
import {
  normId, isRetention, retentionCutoff, fileIdsOf, siteUsageKeys, siteQuotaKeys, hostKey, toMs, toIso,
  TENANT_PATCH_FIELDS,
} from '../../../core/src/store-rules.js';
import { tenantRow, tenantListRow } from '../../../core/src/store-rows.js';
import { migrate } from './pg-schema.js';
import { contentMethods } from './pg-store-content.js';
import { pgParams, jsonParam } from './pg-text.js';
import { systemMethods } from './pg-store-system.js';

export const TENANT_COLS = `id, name, site_url, site_index, indexed_at, retention_days, enabled, excludes,
  dismissed, greeting, site_links, hours, bot_title, accent_color, widget_position, search_limit,
  bubble_icon, bubble_image, robots_mode, expires_at, created_at`;
const JSONB = new Set(['excludes', 'dismissed', 'site_links', 'hours', 'site_index']);
const PRIMARY_LOCK = 'everyreply-primary-tenant';

/**
 * Pool settings from DATABASE_URL and PGPASSWORD (config file values). The
 * password is set on the parsed address only when the address carries none,
 * encoded, so `@`, `:`, `/`, `#` or `%` in it never change the address.
 * @param {string} url @param {string|null|undefined} password
 */
export function pgPoolConfig(url, password) {
  let connectionString = url;
  if (typeof password === 'string' && password !== '') {
    try {
      const u = new URL(url);
      if (u.password === '' && u.hostname !== '') {
        u.password = encodeURIComponent(password);
        connectionString = u.href;
      }
    } catch { /* not a URL (a socket path or key=value form): the client library reads PGPASSWORD itself */ }
  }
  return { connectionString, max: 10 };
}

export class PgStore {
  /** @param {{pool:import('pg').PoolConfig, menuSize?:number, now?:() => number, schemaText?:string}} o */
  constructor(o) {
    this.kind = /** @type {const} */ ('postgres');
    this._pool = new pg.Pool(o.pool);
    this._pool.on('error', () => { /* an idle client failed; the next query reports the fault */ });
    this._menuSize = o.menuSize ?? 4;
    this._now = o.now ?? Date.now;
    this._schemaText = o.schemaText;
    this._lastUs = 0;
  }

  async init() { await migrate(this._pool, this._menuSize, this._schemaText); }
  async close() { await this._pool.end(); }

  /** A write time with a process-monotonic microsecond, so equal milliseconds keep write order. */
  _stamp() {
    // Strictly increasing microseconds: a burst within one millisecond spills into the next.
    const ms = Math.floor(this._now());
    const us = Math.max(ms * 1000, this._lastUs + 1);
    this._lastUs = us;
    return new Date(Math.floor(us / 1000)).toISOString().replace('Z', String(us % 1000).padStart(3, '0') + 'Z');
  }

  _q(text, params) { return this._pool.query(text, pgParams(params)); }

  async _tx(fn) {
    const conn = await this._pool.connect();
    /** @param {string} text @param {unknown[]} [params] */
    const query = (text, params) => conn.query(text, /** @type {any[]} */ (pgParams(params)));
    const c = { query };
    /** @type {unknown} */
    let broken = null;
    try {
      await c.query('BEGIN');
      const out = await fn(/** @type {any} */ (c));
      await c.query('COMMIT');
      return out;
    } catch (err) {
      // the connection already failed; the first error is reported, and the connection is never reused
      await c.query('ROLLBACK').catch((e) => { broken = e; });
      throw err;
    } finally {
      conn.release(/** @type {any} */ (broken ?? undefined));
    }
  }

  async createTenant(f) {
    const expires = toIso(f.expires_at ?? null);
    return this._tx(async (c) => {
      if (expires === null) {
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [PRIMARY_LOCK]);
        const r = await c.query('SELECT 1 FROM tenants WHERE expires_at IS NULL LIMIT 1');
        if (r.rowCount) return { ok: false, code: 'exists' };
      }
      const now = this._stamp();
      const r = await c.query(
        `INSERT INTO tenants (name, site_url, site_index, site_links, robots_mode, expires_at, indexed_at, created_at,
           retention_days, enabled, greeting, bot_title)
         VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6, $7, $7, 30, true, '', '') RETURNING ${TENANT_COLS}`,
        [f.name, f.site_url, jsonParam(f.site_index ?? []), jsonParam(f.site_links ?? []),
          f.robots_mode ?? null, expires, now]);
      return { ok: true, row: tenantRow(r.rows[0]) };
    });
  }

  async getTenant(id) {
    const key = normId(id);
    if (!key) return null;
    const r = await this._q(`SELECT ${TENANT_COLS} FROM tenants WHERE id = $1`, [key]);
    return r.rowCount ? tenantRow(r.rows[0]) : null;
  }

  async listTenants() {
    const r = await this._q(
      `SELECT ${TENANT_COLS},
         CASE WHEN jsonb_typeof(site_index) = 'array' THEN jsonb_array_length(site_index) ELSE 0 END AS pages,
         (SELECT count(*) FROM overrides o WHERE o.tenant_id = t.id) AS n_overrides,
         (SELECT count(*) FROM documents d WHERE d.tenant_id = t.id) AS n_docs,
         (SELECT count(DISTINCT COALESCE(NULLIF(c.session_id, ''), 'solo:' || c.id::text)) FROM conversations c WHERE c.tenant_id = t.id) AS n_conversations,
         (bubble_image IS NOT NULL AND bubble_image <> '') AS has_image
       FROM tenants t WHERE expires_at IS NULL ORDER BY created_at DESC, id DESC`);
    return r.rows.map((x) => tenantListRow(x, { pages: x.pages, overrides: x.n_overrides, docs: x.n_docs,
      conversations: x.n_conversations, has_image: x.has_image }));
  }

  async updateTenant(id, patch) {
    const keys = Object.keys(patch);
    for (const k of keys) if (!TENANT_PATCH_FIELDS.includes(k)) throw new TypeError(`updateTenant: ${k} is not patchable`);
    const key = normId(id);
    if (!key) return null;
    if (!keys.length) return this.getTenant(key);
    const params = [key];
    const sets = keys.map((k) => {
      const v = patch[k] ?? null;
      params.push(k === 'expires_at' ? toIso(v) : JSONB.has(k) ? (v === null ? null : jsonParam(v)) : v);
      return JSONB.has(k) ? `${k} = $${params.length}::jsonb` : `${k} = $${params.length}`;
    });
    const r = await this._q(`UPDATE tenants SET ${sets.join(', ')} WHERE id = $1 RETURNING ${TENANT_COLS}`, params);
    return r.rowCount ? tenantRow(r.rows[0]) : null;
  }

  async setSiteIndex(id, index) {
    const key = normId(id);
    if (!key) return null;
    const r = await this._q(
      `UPDATE tenants SET site_index = $2::jsonb, indexed_at = $3 WHERE id = $1 RETURNING ${TENANT_COLS}`,
      [key, jsonParam(index), this._stamp()]);
    return r.rowCount ? tenantRow(r.rows[0]) : null;
  }

  /** Delete turns older than the site's retention; returns their attachments. */
  async _purge(c, key, days, nowMs, spareId) {
    const cutoff = retentionCutoff(days, nowMs);
    if (cutoff === null) return [];
    const r = await c.query(
      `DELETE FROM conversations WHERE tenant_id = $1 AND created_at < $2
         ${spareId ? 'AND id <> $3 AND attachment IS NULL' : ''} RETURNING attachment`,
      spareId ? [key, new Date(cutoff), spareId] : [key, new Date(cutoff)]);
    return r.rows.map((x) => x.attachment);
  }

  async setRetention(id, days) {
    if (!isRetention(days)) throw new TypeError('setRetention: days must be null or 0-3650');
    const key = normId(id);
    if (!key) return null;
    return this._tx(async (c) => {
      const r = await c.query('UPDATE tenants SET retention_days = $2 WHERE id = $1 RETURNING id', [key, days]);
      if (!r.rowCount) return null;
      const gone = await this._purge(c, key, days, this._now(), null);
      return { retention_days: days, purged: gone.length, files: fileIdsOf(gone) };
    });
  }

  async deleteTenant(id) {
    const key = normId(id);
    if (!key) return null;
    return this._tx(async (c) => {
      const r = await c.query('SELECT id FROM tenants WHERE id = $1 FOR UPDATE', [key]);
      if (!r.rowCount) return null;
      const a = await c.query(
        `SELECT attachment FROM conversations WHERE tenant_id = $1 AND attachment IS NOT NULL
         UNION ALL SELECT attachment FROM overrides WHERE tenant_id = $1 AND attachment IS NOT NULL`, [key]);
      await c.query('DELETE FROM tenants WHERE id = $1', [key]);
      const { keys, prefixes } = siteUsageKeys(key);
      await c.query(
        `DELETE FROM spend_usage WHERE key = ANY($1::text[])
           OR EXISTS (SELECT 1 FROM unnest($2::text[]) p WHERE left(key, length(p)) = p)`, [keys, prefixes]);
      await c.query('DELETE FROM spend_quotas WHERE key = ANY($1::text[])', [siteQuotaKeys(key)]);
      return { files: fileIdsOf(a.rows.map((x) => x.attachment)) };
    });
  }

  async listExpiredTenantIds(now) {
    const ms = toMs(now ?? this._now());
    const r = await this._q('SELECT id FROM tenants WHERE expires_at IS NOT NULL AND expires_at <= $1 ORDER BY id',
      [new Date(ms ?? this._now())]);
    return r.rows.map((x) => x.id);
  }

  async pruneExpiredTenants(now) {
    const ids = [];
    const files = [];
    for (const id of await this.listExpiredTenantIds(now)) {
      const gone = await this.deleteTenant(id);
      if (gone) { ids.push(id); files.push(...gone.files); }
    }
    return { ids, files };
  }

  async temporaryTenantIdsForHost(host) {
    const want = typeof host === 'string' ? host.toLowerCase().replace(/^www\./, '') : '';
    if (!want) return [];
    const r = await this._q('SELECT id, site_url FROM tenants WHERE expires_at IS NOT NULL ORDER BY created_at, id');
    return r.rows.filter((x) => hostKey(x.site_url) === want).map((x) => x.id);
  }
}

Object.assign(PgStore.prototype, contentMethods, systemMethods);
