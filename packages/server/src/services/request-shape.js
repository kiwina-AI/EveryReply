// Request shape checks for the installation-wide routes. A field of the
// wrong type is refused with the framework's own 400 body, as a schema failure
// would be, before anything is written.

/** @param {string} path @param {string} type */
export function shapeError(path, type) {
  return Object.assign(new Error(`${path} must be ${type}`), { statusCode: 400, code: 'FST_ERR_VALIDATION' });
}

/** The JSON body as an object; an absent body is {}. */
export function bodyObject(req) {
  const b = req.body;
  if (b === undefined || b === null) return {};
  // A JSON object only: a parsed upload (a Buffer) or any other kind of body is not a set of fields.
  if (typeof b !== 'object' || Array.isArray(b) || Buffer.isBuffer(b) || ArrayBuffer.isView(b)) throw shapeError('body', 'object');
  return b;
}

/**
 * Check the declared types of the fields present. Types: 'string', 'boolean',
 * 'object', 'array', 'string|null', 'any'.
 * @param {Record<string, unknown>} body @param {Record<string, string>} types
 */
export function checkTypes(body, types) {
  for (const [name, type] of Object.entries(types)) {
    if (!Object.prototype.hasOwnProperty.call(body, name)) continue;
    const v = body[name];
    const okType = type.split('|').some((ty) => (ty === 'null' ? v === null
      : ty === 'array' ? Array.isArray(v)
      : ty === 'object' ? v !== null && typeof v === 'object' && !Array.isArray(v)
        : ty === 'any' || typeof v === ty));
    if (!okType) throw shapeError(`body/${name}`, type.replace('|', ' or '));
  }
  return body;
}
