// One typed mapper per table. Every value leaving any store passes through
// these, so booleans, times, nulls and counts read back identically everywhere.
// Inputs use the Postgres column names; each store renames its own keys first.
import { toIso, money, count, settingText } from './store-rules.js';

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const arr = (v) => (Array.isArray(v) ? clone(v) : []);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? clone(v) : null);
const str = (v) => (typeof v === 'string' ? v : '');
const strOrNull = (v) => (typeof v === 'string' ? v : null);

/** @param {unknown} v @param {boolean} d */
export function bool(v, d) {
  if (v === true || v === 'true' || v === 1 || v === '1') return true;
  if (v === false || v === 'false' || v === 0 || v === '0') return false;
  return d;
}

/** @param {unknown} v */
export function intOrNull(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

/** Attachment objects: `{id, name, mime, inline, size}` or null. */
function attachment(v) {
  const a = obj(v);
  if (!a) return null;
  return { id: str(a.id), name: str(a.name), mime: str(a.mime), inline: bool(a.inline, false), size: count(a.size) };
}

/** @param {Record<string, any>} r */
export function tenantRow(r) {
  return {
    id: str(r.id),
    name: str(r.name),
    site_url: str(r.site_url),
    site_index: arr(r.site_index),
    indexed_at: toIso(r.indexed_at),
    retention_days: r.retention_days === undefined ? 30 : intOrNull(r.retention_days),
    enabled: bool(r.enabled, true),
    excludes: arr(r.excludes),
    dismissed: arr(r.dismissed),
    greeting: str(r.greeting),
    site_links: arr(r.site_links),
    hours: obj(r.hours),
    bot_title: str(r.bot_title),
    accent_color: strOrNull(r.accent_color),
    widget_position: strOrNull(r.widget_position),
    search_limit: intOrNull(r.search_limit),
    bubble_icon: strOrNull(r.bubble_icon),
    bubble_image: strOrNull(r.bubble_image),
    robots_mode: strOrNull(r.robots_mode),
    expires_at: toIso(r.expires_at),
    created_at: toIso(r.created_at),
  };
}

/**
 * One entry of the console's site list.
 * @param {Record<string, any>} r @param {{pages:any, overrides:any, docs:any, conversations:any, has_image:any}} c
 */
export function tenantListRow(r, c) {
  const t = tenantRow(r);
  return {
    id: t.id, name: t.name, site_url: t.site_url, created_at: t.created_at,
    retention_days: t.retention_days, enabled: t.enabled, excludes: t.excludes,
    bot_title: t.bot_title, greeting: t.greeting, site_links: t.site_links, hours: t.hours,
    accent_color: t.accent_color, widget_position: t.widget_position, indexed_at: t.indexed_at,
    search_limit: t.search_limit, bubble_icon: t.bubble_icon, bubble_image: bool(c.has_image, false),
    pages: count(c.pages), overrides: count(c.overrides), docs: count(c.docs), conversations: count(c.conversations),
  };
}

/** @param {Record<string, any>} r */
export function overrideRow(r) {
  return {
    id: str(r.id),
    question: str(r.question),
    answer: str(r.answer),
    url: strOrNull(r.url),
    origin: r.origin === 'suggested' ? 'suggested' : 'manual',
    in_menu: bool(r.in_menu, false),
    attachment: attachment(r.attachment),
    hits: count(r.hits),
    created_at: toIso(r.created_at),
  };
}

/** A document as listed: never the chunks or the bytes. @param {Record<string, any>} r */
export function documentSummary(r) {
  return {
    id: str(r.id),
    name: str(r.name),
    bytes: count(r.bytes),
    mimetype: strOrNull(r.mimetype),
    created_at: toIso(r.created_at),
    chunk_count: r.chunk_count !== undefined ? count(r.chunk_count) : Array.isArray(r.chunks) ? r.chunks.length : 0,
    has_original: r.has_original !== undefined ? bool(r.has_original, false) : typeof r.original === 'string',
  };
}

/** A whole document; `original` is base64 text or null. @param {Record<string, any>} r */
export function documentRow(r) {
  const s = documentSummary(r);
  return { ...s, chunks: arr(r.chunks), original: strOrNull(r.original) };
}

/** @param {Record<string, any>} r */
export function conversationRow(r) {
  return {
    id: str(r.id),
    channel: r.channel === 'voice' ? 'voice' : 'widget',
    question: str(r.question),
    answer: str(r.answer),
    sources: arr(r.sources),
    trace: obj(r.trace) ?? {},
    override_hit: bool(r.override_hit, false),
    session_id: strOrNull(r.session_id),
    attachment: attachment(r.attachment),
    closed: bool(r.closed, false),
    created_at: toIso(r.created_at),
  };
}

/** @param {Record<string, any>} r */
export function adminRow(r) {
  return {
    id: str(r.id),
    email: str(r.email),
    password_hash: strOrNull(r.password_hash),
    sso_provider: strOrNull(r.sso_provider),
    sso_subject: strOrNull(r.sso_subject),
    session_epoch: intOrNull(r.session_epoch) ?? 1,
    created_at: toIso(r.created_at),
    last_login_at: toIso(r.last_login_at),
  };
}

/** An API key including its hash, for verification only. @param {Record<string, any>} r */
export function apiKeyRow(r) {
  return { ...apiKeyListRow(r), key_hash: str(r.key_hash) };
}

/** An API key as listed: never the hash. @param {Record<string, any>} r */
export function apiKeyListRow(r) {
  return {
    prefix: str(r.prefix),
    name: str(r.name),
    scope: r.scope === 'read' ? 'read' : 'full',
    created_at: toIso(r.created_at),
    last_used_at: toIso(r.last_used_at),
    revoked_at: toIso(r.revoked_at),
  };
}

/** @param {Record<string, any>} r */
export function quotaRow(r) {
  return { amount: money(r.amount), window: r.window_kind === 'month' ? 'month' : 'day', currency: str(r.currency) };
}

/** @param {Record<string, any>|null|undefined} r */
export function usageRow(r) {
  return { cost: money(r?.cost), in: count(r?.tokens_in), out: count(r?.tokens_out), calls: count(r?.calls) };
}

/** @param {Record<string, any>} r */
export function blockedRow(r) {
  return { domain: str(r.domain), reason: str(r.reason), created_at: toIso(r.created_at) };
}

/** @param {Record<string, any>} r */
export function tryLogRow(r) {
  const cost = r.cost === null || r.cost === undefined ? null : Number(r.cost);
  return {
    id: str(r.id),
    created_at: toIso(r.created_at),
    kind: strOrNull(r.kind),
    tenant_id: strOrNull(r.tenant_id),
    host: strOrNull(r.host),
    question: strOrNull(r.question),
    answer: strOrNull(r.answer),
    code: strOrNull(r.code),
    cost: Number.isFinite(cost) ? cost : null,
  };
}

/**
 * Installation settings as one prototype-free object of text values.
 * @param {Iterable<[string, unknown]>} entries
 */
export function settingsObject(entries) {
  /** @type {Record<string, string>} */
  const out = Object.create(null);
  for (const [k, v] of entries) {
    const text = settingText(v);
    if (text !== null) out[k] = text;
  }
  return out;
}
