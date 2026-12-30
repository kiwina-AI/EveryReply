// The lookups over a strings table, shared by every runtime. Each runtime loads
// the table its own way (the server and the Worker import the file, the console
// reads it over HTTP) and hands it here; the lookups are the same everywhere.

/**
 * @param {Record<string, string>} strings the product wording, verbatim
 */
export function stringsOf(strings) {
  const table = new Map(Object.entries(strings));

  /** @param {string} key */
  function hasString(key) { return table.has(key); }

  /**
   * @param {string} key
   * @param {Record<string, string|number>} [params]
   */
  function t(key, params) {
    const text = table.get(key);
    if (text === undefined) throw new Error(`strings: unknown key ${key}`);
    if (!params) return text;
    return text.replace(/\{([a-zA-Z0-9_-]+)\}/g, (m, name) =>
      Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : m);
  }

  /**
   * Plural form chosen by count: keys ending .one and .other.
   * @param {string} base @param {number} count @param {Record<string, string|number>} [params]
   */
  function tn(base, count, params = {}) {
    const key = count === 1 && table.has(base + '.one') ? base + '.one' : base + '.other';
    return t(key, { count, ...params });
  }

  /**
   * An optional package adds its own keys at boot; existing keys are never replaced.
   * @param {Record<string, unknown>} more
   */
  function declareStrings(more) {
    for (const [k, v] of Object.entries(more)) if (!table.has(k) && typeof v === 'string') table.set(k, v);
  }

  function allStringKeys() { return [...table.keys()]; }

  return { hasString, t, tn, declareStrings, allStringKeys };
}
