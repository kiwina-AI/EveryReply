// JSON store: curated answers, documents and conversation turns, nested in the
// site object. Every method is synchronous up to its single write.
import { newId } from '../../../core/src/ids.js';
import { normId, parseConversationId, fileIdsOf, toMs, questionKey, storedSessionId } from '../../../core/src/store-rules.js';
import { overrideRow, documentSummary, documentRow, conversationRow } from '../../../core/src/store-rows.js';

const copy = (v) => JSON.parse(JSON.stringify(v ?? null));

/** Find one nested row by id. */
function find(list, id) {
  const key = normId(id);
  return key === null ? undefined : list.find((r) => r && typeof r === 'object' && String(r.id).toLowerCase() === key);
}

/** Newest first by time, later-appended first on equal times. */
function newestFirst(rows) {
  return rows.map((r, i) => ({ r, i, t: toMs(r?.created_at) ?? 0 }))
    .sort((a, b) => b.t - a.t || b.i - a.i).map((x) => x.r);
}

/** @type {Record<string, (this: any, ...a: any[]) => any>} */
export const contentMethods = {
  async listOverrides(tenantId) {
    const t = this._site(tenantId);
    return t ? t.overrides.map(overrideRow) : [];
  },

  async getOverride(tenantId, id) {
    const t = this._site(tenantId);
    const o = t && find(t.overrides, id);
    return o ? overrideRow(o) : null;
  },

  _newOverride(t, f, origin) {
    const inMenu = t.overrides.filter((o) => o.in_menu === true).length < this._menuSize;
    const o = { id: newId(), question: f.question, answer: f.answer, url: f.url ?? null,
      origin, in_menu: inMenu, hits: 0, created_at: this._nowIso() };
    t.overrides.push(o);
    return o;
  },

  async addOverride(tenantId, f) {
    const t = this._site(tenantId);
    if (!t) return null;
    const o = this._newOverride(t, f, f.origin === 'suggested' ? 'suggested' : 'manual');
    return this._done(overrideRow(o));
  },

  async addOverrides(tenantId, drafts) {
    const t = this._site(tenantId);
    if (!t) return null;
    const seen = new Set(t.overrides.map((o) => questionKey(o.question)));
    const added = [];
    for (const d of drafts) {
      const k = questionKey(d.question);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      added.push(this._newOverride(t, d, 'suggested'));
    }
    const rows = added.map(overrideRow);
    return added.length ? this._done(rows) : rows;
  },

  async updateOverride(tenantId, id, f) {
    const t = this._site(tenantId);
    const o = t && find(t.overrides, id);
    if (!o) return null;
    if (typeof f.question === 'string') o.question = f.question;
    if (typeof f.answer === 'string') o.answer = f.answer;
    o.origin = 'manual';
    return this._done(overrideRow(o));
  },

  async setOverrideMenu(tenantId, id, inMenu) {
    const t = this._site(tenantId);
    const o = t && find(t.overrides, id);
    if (!o) return { ok: false, code: 'not_found' };
    if (inMenu && o.in_menu !== true && t.overrides.filter((x) => x.in_menu === true).length >= this._menuSize) {
      return { ok: false, code: 'menu_full' };
    }
    o.in_menu = !!inMenu;
    return this._done({ ok: true, row: overrideRow(o) });
  },

  async setOverrideAttachment(tenantId, id, attachment) {
    const t = this._site(tenantId);
    const o = t && find(t.overrides, id);
    if (!o) return null;
    const old = fileIdsOf([o.attachment]);
    o.attachment = copy(attachment);
    const now = fileIdsOf([o.attachment]);
    return this._done({ row: overrideRow(o), files: old.filter((f) => !now.includes(f)) });
  },

  async incrementOverrideHits(tenantId, id) {
    const t = this._site(tenantId);
    const o = t && find(t.overrides, id);
    if (!o) return null;
    o.hits = (Number.isFinite(o.hits) ? o.hits : 0) + 1;
    return this._done(o.hits);
  },

  async deleteOverride(tenantId, id) {
    const t = this._site(tenantId);
    const o = t && find(t.overrides, id);
    if (!o) return null;
    t.overrides = t.overrides.filter((x) => x !== o);
    return this._done({ files: fileIdsOf([o.attachment]) });
  },

  async listDocuments(tenantId) {
    const t = this._site(tenantId);
    return t ? t.docs.map((d) => documentSummary({ ...d, original: d.data })) : [];
  },

  async listDocumentChunks(tenantId) {
    const t = this._site(tenantId);
    return t ? t.docs.map((d) => ({ id: String(d.id), name: String(d.name ?? ''), chunks: copy(Array.isArray(d.chunks) ? d.chunks : []) })) : [];
  },

  async getDocument(tenantId, id) {
    const t = this._site(tenantId);
    const d = t && find(t.docs, id);
    return d ? documentRow({ ...d, original: d.data }) : null;
  },

  async addDocument(tenantId, f) {
    const t = this._site(tenantId);
    if (!t) return null;
    const d = { id: newId(), name: f.name, bytes: f.bytes ?? 0, mimetype: f.mimetype ?? null,
      chunks: copy(f.chunks ?? []), created_at: this._nowIso() };
    if (typeof f.original === 'string') d.data = f.original;
    t.docs.push(d);
    return this._done(documentSummary({ ...d, original: d.data }));
  },

  async deleteDocument(tenantId, id) {
    const t = this._site(tenantId);
    const d = t && find(t.docs, id);
    if (!d) return null;
    t.docs = t.docs.filter((x) => x !== d);
    return this._done({ files: [] });
  },

  async addConversation(tenantId, f) {
    const t = this._site(tenantId);
    if (!t) return null;
    const row = { id: newId(), channel: f.channel === 'voice' ? 'voice' : 'widget',
      question: f.question ?? '', answer: f.answer ?? '', sources: copy(f.sources ?? []) };
    if (f.trace !== undefined && f.trace !== null) row.trace = copy(f.trace);
    if (f.override_hit) row.override_hit = true;
    row.session_id = storedSessionId(f.session_id);
    if (f.attachment) row.attachment = copy(f.attachment);
    if (f.closed) row.closed = true;
    row.created_at = this._nowIso();
    t.conversations.push(row);
    const gone = this._purgeSite(t, this._now(), { row });
    return this._done({ row: conversationRow(row), purged: gone.length, files: fileIdsOf(gone.map((c) => c.attachment)) });
  },

  async listConversations(tenantId, o = {}) {
    const t = this._site(tenantId);
    if (!t) return [];
    const since = o.since === undefined || o.since === null ? null : toMs(o.since);
    const limit = Number.isInteger(o.limit) && o.limit > 0 ? o.limit : 100;
    const rows = since === null ? t.conversations
      : t.conversations.filter((c) => (toMs(c?.created_at) ?? -Infinity) >= since);
    return newestFirst(rows).slice(0, limit).map(conversationRow);
  },

  async countConversations(tenantId) {
    const t = this._site(tenantId);
    return t ? t.conversations.length : 0;
  },

  async uploadBytes(tenantId) {
    const t = this._site(tenantId);
    if (!t) return 0;
    const size = (x) => (Number.isFinite(x?.attachment?.size) && x.attachment.size > 0 ? x.attachment.size : 0);
    // Every file the site keeps: the visitors' and the curated answers'.
    return t.conversations.reduce((sum, c) => sum + size(c), 0) + (t.overrides ?? []).reduce((sum, o) => sum + size(o), 0);
  },

  async getConversation(tenantId, id) {
    const t = this._site(tenantId);
    const c = t && find(t.conversations, id);
    return c ? conversationRow(c) : null;
  },

  async deleteConversation(tenantId, conversationId) {
    const t = this._site(tenantId);
    const which = parseConversationId(conversationId);
    if (!t || !which) return null;
    const hit = 'solo' in which
      ? (c) => String(c.id).toLowerCase() === which.solo && (c.session_id === null || c.session_id === undefined || c.session_id === '')
      : (c) => c.session_id === which.session;
    const gone = t.conversations.filter(hit);
    if (!gone.length) return { deleted: 0, files: [] };
    t.conversations = t.conversations.filter((c) => !hit(c));
    return this._done({ deleted: gone.length, files: fileIdsOf(gone.map((c) => c.attachment)) });
  },

  async purgeConversations(now) {
    const ms = toMs(now ?? this._now()) ?? this._now();
    const gone = Object.values(this._state.tenants).flatMap((t) => this._purgeSite(t, ms, null));
    if (gone.length) await this._commit();
    return { purged: gone.length, files: fileIdsOf(gone.map((c) => c.attachment)) };
  },
};
