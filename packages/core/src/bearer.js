// The reader of an Authorization header's Bearer value, for the server and the Worker alike.
// The scheme name is matched without regard to case (RFC 9110 section 11.1): bearer and BEARER name the same scheme.

/** @param {unknown} header @returns {string|null} the value after the scheme, trimmed; null when the header is not Bearer */
export function bearerValue(header) {
  if (typeof header !== 'string') return null;
  const m = /^Bearer[ \t]+/i.exec(header);
  return m ? header.slice(m[0].length).trim() : null;
}
