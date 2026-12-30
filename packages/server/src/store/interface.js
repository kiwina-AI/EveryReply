// The store interface. Both server back ends implement exactly these
// methods; the conformance suite in packages/core/src/store-conformance.js is the
// definition of their behaviour, and a reflection test ties the three together.

/**
 * @typedef {{id:string, name:string, mime:string, inline:boolean, size:number}} Attachment
 * @typedef {{
 *   id:string, name:string, site_url:string, site_index:object[], indexed_at:string|null,
 *   retention_days:number|null, enabled:boolean, excludes:string[], dismissed:string[],
 *   greeting:string, site_links:{text:string,url:string}[], hours:object|null, bot_title:string,
 *   accent_color:string|null, widget_position:string|null, search_limit:number|null,
 *   bubble_icon:string|null, bubble_image:string|null, robots_mode:string|null,
 *   expires_at:string|null, created_at:string|null }} Tenant
 * @typedef {{ id:string, name:string, site_url:string, created_at:string|null,
 *   retention_days:number|null, enabled:boolean, excludes:string[], bot_title:string,
 *   greeting:string, site_links:object[], hours:object|null, accent_color:string|null,
 *   widget_position:string|null, indexed_at:string|null, search_limit:number|null,
 *   bubble_icon:string|null, bubble_image:boolean, pages:number, overrides:number,
 *   docs:number, conversations:number }} TenantListEntry
 * @typedef {{ id:string, question:string, answer:string, url:string|null,
 *   origin:'manual'|'suggested', in_menu:boolean, attachment:Attachment|null, hits:number,
 *   created_at:string|null }} Override
 * @typedef {{ id:string, name:string, bytes:number, mimetype:string|null, created_at:string|null,
 *   chunk_count:number, has_original:boolean }} DocumentSummary
 * @typedef {DocumentSummary & {chunks:{text:string,header:string}[], original:string|null}} DocumentFull
 * @typedef {{ id:string, channel:'widget'|'voice', question:string, answer:string, sources:string[],
 *   trace:object, override_hit:boolean, session_id:string|null, attachment:Attachment|null,
 *   closed:boolean, created_at:string|null }} Turn
 * @typedef {{ id:string, email:string, password_hash:string|null, sso_provider:string|null,
 *   sso_subject:string|null, session_epoch:number, created_at:string|null,
 *   last_login_at:string|null }} Admin
 * @typedef {{ prefix:string, name:string, scope:'read'|'full', created_at:string|null,
 *   last_used_at:string|null, revoked_at:string|null }} ApiKeyListed
 * @typedef {ApiKeyListed & {key_hash:string}} ApiKey
 * @typedef {{amount:number, window:'day'|'month', currency:string}} Quota
 * @typedef {{cost:number, in:number, out:number, calls:number}} Usage
 * @typedef {{domain:string, reason:string, created_at:string|null}} Blocked
 * @typedef {{ id:string, created_at:string|null, kind:string|null, tenant_id:string|null,
 *   host:string|null, question:string|null, answer:string|null, code:string|null,
 *   cost:number|null }} TryLogRow
 * @typedef {Date|number|string} TimeLike
 * @typedef {{files:string[]}} Removed  Attachment ids whose files the caller unlinks, after the rows are gone.
 * @typedef {{ok:true, row:any}|{ok:false, code:'exists'|'not_found'|'menu_full'|'conflict'|'closed'}} Outcome
 */

/**
 * @typedef {object} Store
 * @property {'json'|'postgres'} kind
 * @property {() => Promise<void>} init  Open, create or upgrade in place.
 * @property {() => Promise<void>} close  Finish pending writes and release resources.
 *
 * @property {(f:{name:string, site_url:string, site_index?:object[], site_links?:object[], robots_mode?:string|null, expires_at?:TimeLike|null}) => Promise<Outcome>} createTenant  A primary site (no expiry) only when none exists: else `exists`.
 * @property {(id:string) => Promise<Tenant|null>} getTenant
 * @property {() => Promise<TenantListEntry[]>} listTenants  Primary sites only, newest first.
 * @property {(id:string, patch:Partial<Tenant>) => Promise<Tenant|null>} updateTenant
 * @property {(id:string, index:object[]) => Promise<Tenant|null>} setSiteIndex  Also sets indexed_at.
 * @property {(id:string, days:number|null) => Promise<{retention_days:number|null, purged:number, files:string[]}|null>} setRetention
 * @property {(id:string) => Promise<Removed|null>} deleteTenant  With its answers, documents, turns, quota and usage rows.
 * @property {(now?:TimeLike) => Promise<string[]>} listExpiredTenantIds
 * @property {(now?:TimeLike) => Promise<{ids:string[], files:string[]}>} pruneExpiredTenants
 * @property {(host:string) => Promise<string[]>} temporaryTenantIdsForHost
 *
 * @property {(tenantId:string) => Promise<Override[]>} listOverrides  Creation order; [] for an unknown site.
 * @property {(tenantId:string, id:string) => Promise<Override|null>} getOverride
 * @property {(tenantId:string, f:{question:string, answer:string, url?:string|null, origin?:string}) => Promise<Override|null>} addOverride  Joins the menu while it has room.
 * @property {(tenantId:string, drafts:{question:string, answer:string, url?:string|null}[]) => Promise<Override[]|null>} addOverrides  Saved as suggested; skips questions already answered.
 * @property {(tenantId:string, id:string, f:{question?:string, answer?:string}) => Promise<Override|null>} updateOverride  Sets origin manual.
 * @property {(tenantId:string, id:string, inMenu:boolean) => Promise<Outcome>} setOverrideMenu
 * @property {(tenantId:string, id:string, a:Attachment|null) => Promise<{row:Override, files:string[]}|null>} setOverrideAttachment  Returns the replaced file.
 * @property {(tenantId:string, id:string) => Promise<number|null>} incrementOverrideHits
 * @property {(tenantId:string, id:string) => Promise<Removed|null>} deleteOverride
 *
 * @property {(tenantId:string) => Promise<DocumentSummary[]>} listDocuments
 * @property {(tenantId:string) => Promise<{id:string, name:string, chunks:object[]}[]>} listDocumentChunks
 * @property {(tenantId:string, id:string) => Promise<DocumentFull|null>} getDocument
 * @property {(tenantId:string, d:{name:string, bytes:number, mimetype?:string|null, original?:string|null, chunks:object[]}) => Promise<DocumentSummary|null>} addDocument
 * @property {(tenantId:string, id:string) => Promise<Removed|null>} deleteDocument
 *
 * @property {(tenantId:string, t:Partial<Turn>) => Promise<{row:Turn, purged:number, files:string[]}|null>} addConversation  Purges by retention, sparing this row and rows with a file.
 * @property {(tenantId:string, o?:{since?:TimeLike, limit?:number}) => Promise<Turn[]>} listConversations  Newest first.
 * @property {(tenantId:string) => Promise<number>} countConversations
 * @property {(tenantId:string) => Promise<number>} uploadBytes  Total size of the files the site keeps: its stored turns' and its curated answers'.
 * @property {(tenantId:string, id:string) => Promise<Turn|null>} getConversation
 * @property {(tenantId:string, conversationId:string) => Promise<{deleted:number, files:string[]}|null>} deleteConversation  A session id or `solo:<turn id>`.
 * @property {(now?:TimeLike) => Promise<{purged:number, files:string[]}>} purgeConversations  The scheduled sweep, nothing spared.
 *
 * @property {() => Promise<number>} countAdmins
 * @property {() => Promise<Admin[]>} listAdmins
 * @property {(id:string) => Promise<Admin|null>} getAdmin
 * @property {(email:string) => Promise<Admin|null>} getAdminByEmail
 * @property {(provider:string, subject:string) => Promise<Admin|null>} getAdminBySso
 * @property {(claim:{secret:string, expires:number}, a:{email:string, password_hash?:string|null, sso_provider?:string|null, sso_subject?:string|null}) => Promise<Outcome>} claimSetup  Atomic token check, admin insert and token delete.
 * @property {(id:string, hash:string) => Promise<Admin|null>} setAdminPassword  Increments session_epoch.
 * @property {(id:string) => Promise<Admin|null>} bumpSessionEpoch  Revokes every session of the account.
 * @property {(id:string, provider:string, subject:string) => Promise<Outcome>} linkAdminSso
 * @property {(id:string) => Promise<Admin|null>} unlinkAdminSso  Returns the row as it was before.
 * @property {(id:string) => Promise<Admin|null>} touchAdminLogin
 * @property {() => Promise<number>} deleteAllAdmins
 *
 * @property {(k:{prefix:string, name:string, key_hash:string, scope:'read'|'full'}) => Promise<Outcome>} createApiKey
 * @property {(prefix:string) => Promise<ApiKey|null>} getApiKey
 * @property {() => Promise<ApiKeyListed[]>} listApiKeys  Newest first, never the hash.
 * @property {(prefix:string) => Promise<boolean>} touchApiKey  At most one write per minute per key.
 * @property {(prefix:string) => Promise<boolean>} revokeApiKey
 *
 * @property {() => Promise<Record<string,string>>} getSettings
 * @property {(patch:Record<string, string|number|boolean|null>) => Promise<Record<string,string>>} patchSettings  All or none; null deletes.
 * @property {(name:string) => Promise<string|null>} getSecret
 * @property {(name:string, value:string) => Promise<void>} setSecret
 * @property {(name:string) => Promise<boolean>} deleteSecret
 * @property {(name:string, generate:() => string|Promise<string>) => Promise<string>} getOrCreateSecret
 *
 * @property {(key:string) => Promise<Quota|null>} getQuota
 * @property {(key:string, q:Quota|null) => Promise<boolean>} setQuota  False for a malformed key.
 * @property {() => Promise<Record<string, Quota>>} listQuotas
 * @property {(key:string, period:string, d:{cost?:number, in?:number, out?:number}) => Promise<Usage>} addUsage  Atomic; the state after.
 * @property {(key:string, period:string) => Promise<Usage>} getUsage  Zeros when absent.
 * @property {(key:string) => Promise<(Usage & {period:string})[]>} listUsage  Oldest first.
 * @property {(prefix:string, before:string) => Promise<number>} pruneUsage  Day and month periods only.
 * @property {(key:string) => Promise<number>} deleteUsageKey
 * @property {(prefix:string) => Promise<number>} deleteUsagePrefix
 * @property {(key:string, period:string) => Promise<boolean>} clearUsage
 *
 * @property {(domain:string, reason?:string) => Promise<Blocked>} blockDomain  Keeps the first reason and time.
 * @property {(domain:string) => Promise<boolean>} isBlocked
 * @property {() => Promise<Blocked[]>} listBlockedDomains
 * @property {(domain:string) => Promise<boolean>} unblockDomain
 * @property {(r:Partial<TryLogRow>) => Promise<TryLogRow>} addTryLog
 * @property {(since:TimeLike) => Promise<TryLogRow[]>} listTryLog  Oldest first.
 * @property {(before:TimeLike) => Promise<number>} pruneTryLog
 */

/** Every method of the interface, in the order above. */
export const STORE_METHODS = Object.freeze([
  'init', 'close',
  'createTenant', 'getTenant', 'listTenants', 'updateTenant', 'setSiteIndex', 'setRetention',
  'deleteTenant', 'listExpiredTenantIds', 'pruneExpiredTenants', 'temporaryTenantIdsForHost',
  'listOverrides', 'getOverride', 'addOverride', 'addOverrides', 'updateOverride',
  'setOverrideMenu', 'setOverrideAttachment', 'incrementOverrideHits', 'deleteOverride',
  'listDocuments', 'listDocumentChunks', 'getDocument', 'addDocument', 'deleteDocument',
  'addConversation', 'listConversations', 'countConversations', 'uploadBytes', 'getConversation',
  'deleteConversation', 'purgeConversations',
  'countAdmins', 'listAdmins', 'getAdmin', 'getAdminByEmail', 'getAdminBySso', 'claimSetup',
  'setAdminPassword', 'bumpSessionEpoch', 'linkAdminSso', 'unlinkAdminSso', 'touchAdminLogin', 'deleteAllAdmins',
  'createApiKey', 'getApiKey', 'listApiKeys', 'touchApiKey', 'revokeApiKey',
  'getSettings', 'patchSettings', 'getSecret', 'setSecret', 'deleteSecret', 'getOrCreateSecret',
  'getQuota', 'setQuota', 'listQuotas',
  'addUsage', 'getUsage', 'listUsage', 'pruneUsage', 'deleteUsageKey', 'deleteUsagePrefix', 'clearUsage',
  'blockDomain', 'isBlocked', 'listBlockedDomains', 'unblockDomain',
  'addTryLog', 'listTryLog', 'pruneTryLog',
]);

/** Every table that grows by itself, and the store method that prunes it. */
export const PRUNERS = Object.freeze({
  conversations: 'purgeConversations',
  spend_usage: 'pruneUsage',
  try_log: 'pruneTryLog',
  tenants: 'pruneExpiredTenants',
});

/** Methods that delete rows naming files, and therefore return `files`. */
export const FILE_RETURNING = Object.freeze([
  'deleteTenant', 'pruneExpiredTenants', 'setRetention', 'deleteOverride', 'setOverrideAttachment',
  'deleteDocument', 'addConversation', 'deleteConversation', 'purgeConversations',
]);

/** Deleting methods whose rows name no file on disk. A new delete must be classified. */
export const NO_FILE_DELETES = Object.freeze([
  'deleteSecret', 'deleteAllAdmins', 'deleteUsageKey', 'deleteUsagePrefix', 'pruneUsage', 'pruneTryLog',
]);
