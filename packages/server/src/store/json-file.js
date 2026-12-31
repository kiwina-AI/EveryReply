// The JSON store's document on disk: opening rules, upgrade backfill and the
// serialised flush queue.
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { newId, safeMap } from '../../../core/src/ids.js';
import { writeAtomic } from '../util/atomic-write.js';
import { ensurePrivateDir } from '../util/private-dir.js';

const MAP_KEYS = ['secrets', 'settings', 'quotas', 'usage'];

/** A prototype-free copy of a parsed object, every key ordinary. */
function toMap(v) {
  const m = safeMap();
  if (v && typeof v === 'object' && !Array.isArray(v)) for (const k of Object.keys(v)) m[k] = v[k];
  return m;
}

export function emptyState() {
  return { tenants: safeMap(), admins: [], api_keys: [], secrets: safeMap(), settings: safeMap(),
    quotas: safeMap(), usage: safeMap(), blocked_domains: safeMap() };
}

/**
 * Apply the upgrade backfill to a parsed document. Returns whether anything changed.
 * @param {any} doc @param {number} menuSize
 */
export function backfill(doc, menuSize) {
  let changed = false;
  const set = (o, k, v) => { o[k] = v; changed = true; };
  if (!doc.tenants || typeof doc.tenants !== 'object' || Array.isArray(doc.tenants)) set(doc, 'tenants', {});
  for (const k of ['admins', 'api_keys']) if (!Array.isArray(doc[k])) set(doc, k, []);
  for (const k of MAP_KEYS) if (!doc[k] || typeof doc[k] !== 'object' || Array.isArray(doc[k])) set(doc, k, {});
  for (const k of Object.keys(doc.usage)) {
    const inner = doc.usage[k];
    if (!inner || typeof inner !== 'object' || Array.isArray(inner)) set(doc.usage, k, {});
  }
  for (const id of Object.keys(doc.tenants)) {
    const t = doc.tenants[id];
    if (!t || typeof t !== 'object') continue;
    for (const k of ['overrides', 'docs', 'conversations', 'site_index', 'excludes', 'site_links']) {
      if (!Array.isArray(t[k])) set(t, k, []);
    }
    if (!('retention_days' in t)) set(t, 'retention_days', 30);
    if (!('enabled' in t)) set(t, 'enabled', true);
    for (const k of ['bot_title', 'greeting']) if (!(k in t)) set(t, k, '');
    for (const k of ['hours', 'accent_color', 'widget_position', 'search_limit', 'bubble_icon',
      'bubble_image', 'robots_mode', 'expires_at']) if (!(k in t)) set(t, k, null);
    if (!('indexed_at' in t)) set(t, 'indexed_at', t.created_at ?? null);
    const menuMissing = t.overrides.some((o) => o && typeof o === 'object' && !('in_menu' in o));
    // Answers already in the menu keep their place; the missing ones fill what is left of it, in order.
    let inMenu = t.overrides.filter((o) => o && typeof o === 'object' && o.in_menu === true).length;
    t.overrides.forEach((o) => {
      if (!o || typeof o !== 'object') return;
      if (!o.id) set(o, 'id', newId());
      if (!('hits' in o)) set(o, 'hits', 0);
      if (menuMissing && !('in_menu' in o)) {
        const take = inMenu < menuSize;
        set(o, 'in_menu', take);
        if (take) inMenu += 1;
      }
    });
  }
  return changed;
}

/** Turn every map of a backfilled document into a prototype-free map. */
function harden(doc) {
  const out = emptyState();
  out.tenants = toMap(doc.tenants);
  for (const id of Object.keys(out.tenants)) {
    const t = out.tenants[id];
    if (!t || typeof t !== 'object' || Array.isArray(t)) delete out.tenants[id];
  }
  out.admins = doc.admins;
  out.api_keys = doc.api_keys;
  for (const k of MAP_KEYS) out[k] = toMap(doc[k]);
  for (const k of Object.keys(out.usage)) out.usage[k] = toMap(out.usage[k]);
  out.blocked_domains = toMap(doc.blocked_domains);
  if (Array.isArray(doc.try_log)) out.try_log = doc.try_log;
  return out;
}

/**
 * Read the store file. A missing file is a new installation; a file that cannot
 * be read or parsed stops start-up and is never replaced.
 * @returns {Promise<{state:any, write:boolean}>}
 */
export async function loadDocument(path, menuSize) {
  // The store's folder is private before the store is read or written, whoever made it.
  await ensurePrivateDir(dirname(path));
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    if (/** @type {any} */ (err).code !== 'ENOENT') throw err;
    return { state: emptyState(), write: true };
  }
  const doc = JSON.parse(text);
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new TypeError(`JSON store ${path}: not an object`);
  const changed = backfill(doc, menuSize);
  return { state: harden(doc), write: changed };
}

/**
 * Serialised whole-document writes. Each flush snapshots the state when its turn
 * comes, so an older snapshot is never renamed over a newer one. After a
 * failed write the last durable state is reloaded and pending callers are failed.
 */
export class FlushQueue {
  /** @param {{path:string, getState:() => any, reload:() => Promise<void>, write?:typeof writeAtomic}} o */
  constructor(o) {
    this.o = o;
    this.chain = Promise.resolve();
    /** @type {Promise<void>|null} */
    this.pending = null;
    /** Moves on once a failed write has reloaded the state: a write asked for before then carries a change the reload took away. */
    this.epoch = 0;
  }

  /** Resolves once every change made before the call is on disk. */
  flush() {
    if (this.pending) return this.pending;
    const epoch = this.epoch;
    const run = this.chain.then(async () => {
      // A write asked for before a failed write finished reloading is never reported as done: its change is gone.
      if (epoch !== this.epoch) throw new Error('JSON store: changes discarded after a failed write');
      if (this.pending === run) this.pending = null;
      else throw new Error('JSON store: changes discarded after a failed write');
      const text = JSON.stringify(this.o.getState(), null, 2) + '\n';
      try {
        await (this.o.write ?? writeAtomic)(this.o.path, text, { mode: 0o600, forceMode: true, syncDir: true });
      } catch (err) {
        this.pending = null;
        try {
          await this.o.reload();
        } finally {
          // Every write asked for until now, during the reload included, fails; the next one starts afresh.
          this.epoch += 1;
          this.pending = null;
        }
        throw err;
      }
    });
    this.pending = run;
    this.chain = run.catch(() => { /* the caller of flush() receives this failure */ });
    return run;
  }

  /** Resolves when every queued write has settled. */
  async idle() { await this.chain; }
}
