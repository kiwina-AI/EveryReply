// Postgres store: curated answers, documents and conversation turns. Writes that
// must see the site row lock it first, so a site deletion and a write naming a
// file never interleave.
import { normId, parseConversationId, fileIdsOf, toMs, questionKey, storedSessionId } from '../../../core/src/store-rules.js';
import { overrideRow, documentSummary, documentRow, conversationRow } from '../../../core/src/store-rows.js';
import { jsonParam } from './pg-text.js';

const OVR = 'id, question, answer, url, origin, in_menu, attachment, hits, created_at';
const DOC_SUMMARY = `id, name, bytes, mimetype, created_at, jsonb_array_length(chunks) AS chunk_count,
  original IS NOT NULL AS has_original`;
const TURN = 'id, channel, question, answer, sources, trace, override_hit, session_id, attachment, closed, created_at';
const docOut = (r) => documentRow({ ...r, original: r.original ? Buffer.from(r.original).toString('base64') : null });

/** Lock the site row for this transaction; false when the site is gone. */
async function lockSite(c, key, mode = 'FOR UPDATE') {
  const r = await c.query(`SELECT id, retention_days FROM tenants WHERE id = $1 ${mode}`, [key]);
  return r.rowCount ? r.rows[0] : null;
}

/** @type {Record<string, (this: any, ...a: any[]) => any>} */
export const contentMethods = {
  async listOverrides(tenantId) {
    const key = normId(tenantId);
    if (!key) return [];
    const r = await this._q(`SELECT ${OVR} FROM overrides WHERE tenant_id = $1 ORDER BY created_at, id`, [key]);
    return r.rows.map(overrideRow);
  },

  async getOverride(tenantId, id) {
    const t = normId(tenantId), o = normId(id);
    if (!t || !o) return null;
    const r = await this._q(`SELECT ${OVR} FROM overrides WHERE tenant_id = $1 AND id = $2`, [t, o]);
    return r.rowCount ? overrideRow(r.rows[0]) : null;
  },

  async _insertOverride(c, key, f, origin) {
    const n = await c.query('SELECT count(*)::int AS n FROM overrides WHERE tenant_id = $1 AND in_menu', [key]);
    const r = await c.query(
      `INSERT INTO overrides (tenant_id, question, answer, url, origin, in_menu, hits, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 0, $7) RETURNING ${OVR}`,
      [key, f.question, f.answer, f.url ?? null, origin, n.rows[0].n < this._menuSize, this._stamp()]);
    return overrideRow(r.rows[0]);
  },

  async addOverride(tenantId, f) {
    const key = normId(tenantId);
    if (!key) return null;
    return this._tx(async (c) => {
      if (!(await lockSite(c, key))) return null;
      return this._insertOverride(c, key, f, f.origin === 'suggested' ? 'suggested' : 'manual');
    });
  },

  async addOverrides(tenantId, drafts) {
    const key = normId(tenantId);
    if (!key) return null;
    return this._tx(async (c) => {
      if (!(await lockSite(c, key))) return null;
      const have = await c.query('SELECT question FROM overrides WHERE tenant_id = $1', [key]);
      const seen = new Set(have.rows.map((x) => questionKey(x.question)));
      const added = [];
      for (const d of drafts) {
        const k = questionKey(d.question);
        if (!k || seen.has(k)) continue;
        seen.add(k);
        added.push(await this._insertOverride(c, key, d, 'suggested'));
      }
      return added;
    });
  },

  async updateOverride(tenantId, id, f) {
    const t = normId(tenantId), o = normId(id);
    if (!t || !o) return null;
    const r = await this._q(
      `UPDATE overrides SET question = COALESCE($3, question), answer = COALESCE($4, answer), origin = 'manual'
       WHERE tenant_id = $1 AND id = $2 RETURNING ${OVR}`,
      [t, o, typeof f.question === 'string' ? f.question : null, typeof f.answer === 'string' ? f.answer : null]);
    return r.rowCount ? overrideRow(r.rows[0]) : null;
  },

  async setOverrideMenu(tenantId, id, inMenu) {
    const t = normId(tenantId), o = normId(id);
    if (!t || !o) return { ok: false, code: 'not_found' };
    return this._tx(async (c) => {
      if (!(await lockSite(c, t))) return { ok: false, code: 'not_found' };
      const cur = await c.query('SELECT in_menu FROM overrides WHERE tenant_id = $1 AND id = $2', [t, o]);
      if (!cur.rowCount) return { ok: false, code: 'not_found' };
      if (inMenu && !cur.rows[0].in_menu) {
        const n = await c.query('SELECT count(*)::int AS n FROM overrides WHERE tenant_id = $1 AND in_menu', [t]);
        if (n.rows[0].n >= this._menuSize) return { ok: false, code: 'menu_full' };
      }
      const r = await c.query(`UPDATE overrides SET in_menu = $3 WHERE tenant_id = $1 AND id = $2 RETURNING ${OVR}`,
        [t, o, !!inMenu]);
      return { ok: true, row: overrideRow(r.rows[0]) };
    });
  },

  async setOverrideAttachment(tenantId, id, attachment) {
    const t = normId(tenantId), o = normId(id);
    if (!t || !o) return null;
    return this._tx(async (c) => {
      const cur = await c.query('SELECT attachment FROM overrides WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [t, o]);
      if (!cur.rowCount) return null;
      const r = await c.query(`UPDATE overrides SET attachment = $3::jsonb WHERE tenant_id = $1 AND id = $2 RETURNING ${OVR}`,
        [t, o, attachment ? jsonParam(attachment) : null]);
      const now = fileIdsOf([attachment]);
      return { row: overrideRow(r.rows[0]), files: fileIdsOf([cur.rows[0].attachment]).filter((f) => !now.includes(f)) };
    });
  },

  async incrementOverrideHits(tenantId, id) {
    const t = normId(tenantId), o = normId(id);
    if (!t || !o) return null;
    const r = await this._q('UPDATE overrides SET hits = hits + 1 WHERE tenant_id = $1 AND id = $2 RETURNING hits', [t, o]);
    return r.rowCount ? Number(r.rows[0].hits) : null;
  },

  async deleteOverride(tenantId, id) {
    const t = normId(tenantId), o = normId(id);
    if (!t || !o) return null;
    const r = await this._q('DELETE FROM overrides WHERE tenant_id = $1 AND id = $2 RETURNING attachment', [t, o]);
    return r.rowCount ? { files: fileIdsOf([r.rows[0].attachment]) } : null;
  },

  async listDocuments(tenantId) {
    const key = normId(tenantId);
    if (!key) return [];
    const r = await this._q(`SELECT ${DOC_SUMMARY} FROM documents WHERE tenant_id = $1 ORDER BY created_at, id`, [key]);
    return r.rows.map(documentSummary);
  },

  async listDocumentChunks(tenantId) {
    const key = normId(tenantId);
    if (!key) return [];
    const r = await this._q('SELECT id, name, chunks FROM documents WHERE tenant_id = $1 ORDER BY created_at, id', [key]);
    return r.rows.map((x) => ({ id: x.id, name: x.name, chunks: Array.isArray(x.chunks) ? x.chunks : [] }));
  },

  async getDocument(tenantId, id) {
    const t = normId(tenantId), d = normId(id);
    if (!t || !d) return null;
    const r = await this._q('SELECT id, name, bytes, mimetype, created_at, chunks, original FROM documents WHERE tenant_id = $1 AND id = $2', [t, d]);
    return r.rowCount ? docOut(r.rows[0]) : null;
  },

  async addDocument(tenantId, f) {
    const key = normId(tenantId);
    if (!key) return null;
    return this._tx(async (c) => {
      if (!(await lockSite(c, key, 'FOR KEY SHARE'))) return null;
      const r = await c.query(
        `INSERT INTO documents (tenant_id, name, bytes, mimetype, original, chunks, created_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7) RETURNING ${DOC_SUMMARY}`,
        [key, f.name, f.bytes ?? 0, f.mimetype ?? null,
          typeof f.original === 'string' ? Buffer.from(f.original, 'base64') : null,
          jsonParam(f.chunks ?? []), this._stamp()]);
      return documentSummary(r.rows[0]);
    });
  },

  async deleteDocument(tenantId, id) {
    const t = normId(tenantId), d = normId(id);
    if (!t || !d) return null;
    const r = await this._q('DELETE FROM documents WHERE tenant_id = $1 AND id = $2', [t, d]);
    return r.rowCount ? { files: [] } : null;
  },

  async addConversation(tenantId, f) {
    const key = normId(tenantId);
    if (!key) return null;
    return this._tx(async (c) => {
      const site = await lockSite(c, key, 'FOR KEY SHARE');
      if (!site) return null;
      const r = await c.query(
        `INSERT INTO conversations (tenant_id, channel, question, answer, sources, trace, override_hit, session_id,
           attachment, closed, created_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9::jsonb, $10, $11) RETURNING ${TURN}`,
        [key, f.channel === 'voice' ? 'voice' : 'widget', f.question ?? '', f.answer ?? '',
          jsonParam(f.sources ?? []), jsonParam(f.trace ?? {}), !!f.override_hit,
          storedSessionId(f.session_id),
          f.attachment ? jsonParam(f.attachment) : null, !!f.closed, this._stamp()]);
      const row = r.rows[0];
      const gone = await this._purge(c, key, site.retention_days, this._now(), row.id);
      return { row: conversationRow(row), purged: gone.length, files: fileIdsOf(gone) };
    });
  },

  async listConversations(tenantId, o = {}) {
    const key = normId(tenantId);
    if (!key) return [];
    const since = o.since === undefined || o.since === null ? null : toMs(o.since);
    const limit = Number.isInteger(o.limit) && o.limit > 0 ? o.limit : 100;
    const r = await this._q(
      `SELECT ${TURN} FROM conversations WHERE tenant_id = $1 AND ($2::timestamptz IS NULL OR created_at >= $2)
       ORDER BY created_at DESC, id DESC LIMIT $3`, [key, since === null ? null : new Date(since), limit]);
    return r.rows.map(conversationRow);
  },

  async countConversations(tenantId) {
    const key = normId(tenantId);
    if (!key) return 0;
    const r = await this._q('SELECT count(*)::int AS n FROM conversations WHERE tenant_id = $1', [key]);
    return r.rows[0].n;
  },

  async uploadBytes(tenantId) {
    const key = normId(tenantId);
    if (!key) return 0;
    // Every file the site keeps: the visitors' and the curated answers'. A size is cast only once it is a
    // number: CASE decides before its branch is evaluated, which an AND inside one WHEN does not promise.
    const r = await this._q(`SELECT COALESCE(SUM(CASE WHEN jsonb_typeof(attachment->'size') = 'number'
      THEN GREATEST((attachment->>'size')::numeric, 0) ELSE 0 END), 0)::float8 AS n FROM (
        SELECT attachment FROM conversations WHERE tenant_id = $1 AND attachment IS NOT NULL
        UNION ALL SELECT attachment FROM overrides WHERE tenant_id = $1 AND attachment IS NOT NULL) f`, [key]);
    return r.rows[0].n;
  },

  async getConversation(tenantId, id) {
    const t = normId(tenantId), c = normId(id);
    if (!t || !c) return null;
    const r = await this._q(`SELECT ${TURN} FROM conversations WHERE tenant_id = $1 AND id = $2`, [t, c]);
    return r.rowCount ? conversationRow(r.rows[0]) : null;
  },

  async deleteConversation(tenantId, conversationId) {
    const key = normId(tenantId);
    const which = parseConversationId(conversationId);
    if (!key || !which) return null;
    return this._tx(async (c) => {
      if (!(await lockSite(c, key))) return null;
      const r = 'solo' in which
        ? await c.query("DELETE FROM conversations WHERE tenant_id = $1 AND id = $2 AND (session_id IS NULL OR session_id = '') RETURNING attachment", [key, which.solo])
        : await c.query('DELETE FROM conversations WHERE tenant_id = $1 AND session_id = $2 RETURNING attachment', [key, which.session]);
      return { deleted: r.rowCount, files: fileIdsOf(r.rows.map((x) => x.attachment)) };
    });
  },

  async purgeConversations(now) {
    const ms = toMs(now ?? this._now()) ?? this._now();
    const r = await this._q(
      `DELETE FROM conversations c USING tenants t
        WHERE c.tenant_id = t.id AND t.retention_days IS NOT NULL AND t.retention_days >= 0
          AND c.created_at < $1::timestamptz - make_interval(secs => t.retention_days::double precision * 86400)
        RETURNING c.attachment`, [new Date(ms)]);
    return { purged: r.rowCount, files: fileIdsOf(r.rows.map((x) => x.attachment)) };
  },
};
