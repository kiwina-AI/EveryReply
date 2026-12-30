// Row identifiers: lower-case version-4 UUIDs. A value of any other shape names no row.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function newId() { return crypto.randomUUID(); }

/** @param {unknown} v */
export function isId(v) { return typeof v === 'string' && UUID.test(v); }

/** A map that cannot be reached through Object.prototype names. */
export function safeMap() { return Object.create(null); }
