// The JSON file store: one document, every change synchronous in memory and then
// one serialised atomic write. Sites and their deletion live here; curated
// answers, documents and turns in json-store-content.js; the rest in
// json-store-system.js.
import { newId } from '../../../core/src/ids.js';
import {
  normId, retentionCutoff, isRetention, fileIdsOf, siteUsageKeys, siteQuotaKeys,
  hostKey, toMs, toIso, TENANT_PATCH_FIELDS,
} from '../../../core/src/store-rules.js';
import { tenantRow, tenantListRow } from '../../../core/src/store-rows.js';
import { loadDocument, FlushQueue } from './json-file.js';
import { contentMethods } from './json-store-content.js';
import { systemMethods } from './json-store-system.js';


/** Conversations, as the Chats screen groups turns: one per session, and one per turn without a session. @param {any[]} turns */
function conversationCount(turns) {
  return new Set(turns.map((c) => (typeof c?.session_id === 'string' && c.session_id !== '' ? c.session_id : `solo:${c?.id}`))).size;
}

export class JsonStore {
  /** @param {{path:string, menuSize?:number, now?:() => number, write?:any}} o */
  constructor(o) {
    this.kind = /** @type {const} */ ('json');
    this._path = o.path;
    this._menuSize = o.menuSize ?? 4;
    this._now = o.now ?? Date.now;
    /** @type {any} */
    this._state = null;
    this._queue = new FlushQueue({
      path: o.path, write: o.write,
      getState: () => this._state,
      reload: async () => { this._state = (await loadDocument(this._path, this._menuSize)).state; },
    });
  }

  async init() {
    const { state, write } = await loadDocument(this._path, this._menuSize);
    this._state = state;
    if (write) await this._commit();
  }

  async close() { await this._queue.idle(); }

  /** Write the document; resolves when every change made so far is durable. */
  _commit() { return this._queue.flush(); }

  /** Write, then resolve to a result computed before the write began. */
  _done(result) { return this._commit().then(() => result); }

  _nowIso() { return new Date(this._now()).toISOString(); }

  /** The live site object, or undefined when the id names none. */
  _site(id) {
    const key = normId(id);
    return key !== null && Object.hasOwn(this._state.tenants, key) ? this._state.tenants[key] : undefined;
  }

  /** Remove turns older than retention; returns the removed rows. */
  _purgeSite(t, nowMs, spare) {
    const cutoff = retentionCutoff(t.retention_days ?? null, nowMs);
    if (cutoff === null) return [];
    const gone = [];
    t.conversations = t.conversations.filter((c) => {
      const at = toMs(c?.created_at);
      const old = at !== null && at < cutoff;
      if (old && !(spare && (c === spare.row || c.attachment))) { gone.push(c); return false; }
      return true;
    });
    return gone;
  }

  async createTenant(f) {
    const now = this._nowIso();
    const expires = toIso(f.expires_at ?? null);
    if (expires === null && Object.values(this._state.tenants).some((t) => t.expires_at == null)) {
      return { ok: false, code: 'exists' };
    }
    const id = newId();
    const t = {
      id, name: f.name, site_url: f.site_url, site_index: f.site_index ?? [],
      overrides: [], docs: [], conversations: [],
      retention_days: 30, enabled: true, excludes: [], dismissed: [], bot_title: '', greeting: '',
      site_links: f.site_links ?? [], hours: null, accent_color: null, widget_position: null,
      search_limit: null, bubble_icon: null, bubble_image: null, indexed_at: now,
      robots_mode: f.robots_mode ?? null, expires_at: expires, created_at: now,
    };
    this._state.tenants[id] = JSON.parse(JSON.stringify(t));
    return this._done({ ok: true, row: tenantRow(this._state.tenants[id]) });
  }

  async getTenant(id) {
    const t = this._site(id);
    return t ? tenantRow(t) : null;
  }

  async listTenants() {
    return Object.values(this._state.tenants)
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => t.expires_at == null)
      .sort((a, b) => (toMs(b.t.created_at) ?? 0) - (toMs(a.t.created_at) ?? 0) || b.i - a.i)
      .map(({ t }) => tenantListRow(t, {
        pages: Array.isArray(t.site_index) ? t.site_index.length : 0,
        overrides: t.overrides.length, docs: t.docs.length, conversations: conversationCount(t.conversations),
        has_image: typeof t.bubble_image === 'string' && t.bubble_image !== '',
      }));
  }

  async updateTenant(id, patch) {
    const t = this._site(id);
    if (!t) return null;
    for (const k of Object.keys(patch)) {
      if (!TENANT_PATCH_FIELDS.includes(k)) throw new TypeError(`updateTenant: ${k} is not patchable`);
    }
    for (const k of Object.keys(patch)) {
      t[k] = k === 'expires_at' ? toIso(patch[k]) : JSON.parse(JSON.stringify(patch[k] ?? null));
    }
    return this._done(tenantRow(t));
  }

  async setSiteIndex(id, index) {
    const t = this._site(id);
    if (!t) return null;
    t.site_index = JSON.parse(JSON.stringify(index));
    t.indexed_at = this._nowIso();
    return this._done(tenantRow(t));
  }

  async setRetention(id, days) {
    if (!isRetention(days)) throw new TypeError('setRetention: days must be null or 0-3650');
    const t = this._site(id);
    if (!t) return null;
    t.retention_days = days;
    const gone = this._purgeSite(t, this._now(), null);
    return this._done({ retention_days: days, purged: gone.length, files: fileIdsOf(gone.map((c) => c.attachment)) });
  }

  /** Remove one site with everything it owns; no write. */
  _dropSite(key) {
    const t = this._state.tenants[key];
    const files = fileIdsOf([...t.conversations, ...t.overrides].map((r) => r?.attachment));
    delete this._state.tenants[key];
    const { keys, prefixes } = siteUsageKeys(key);
    for (const k of Object.keys(this._state.usage)) {
      if (keys.includes(k) || prefixes.some((p) => k.startsWith(p))) delete this._state.usage[k];
    }
    for (const k of siteQuotaKeys(key)) delete this._state.quotas[k];
    return files;
  }

  async deleteTenant(id) {
    const key = normId(id);
    if (!this._site(key)) return null;
    const files = this._dropSite(key);
    return this._done({ files });
  }

  _expiredKeys(now) {
    const ms = toMs(now ?? this._now());
    return Object.keys(this._state.tenants).filter((k) => {
      const at = toMs(this._state.tenants[k].expires_at);
      return at !== null && ms !== null && at <= ms;
    }).sort();
  }

  async listExpiredTenantIds(now) { return this._expiredKeys(now); }

  async pruneExpiredTenants(now) {
    const ids = this._expiredKeys(now);
    const files = ids.flatMap((k) => this._dropSite(k));
    if (ids.length) await this._commit();
    return { ids, files };
  }

  async temporaryTenantIdsForHost(host) {
    const want = typeof host === 'string' ? host.toLowerCase().replace(/^www\./, '') : '';
    if (!want) return [];
    return Object.keys(this._state.tenants).filter((k) => {
      const t = this._state.tenants[k];
      return t.expires_at != null && hostKey(t.site_url) === want;
    });
  }
}

Object.assign(JsonStore.prototype, contentMethods, systemMethods);
