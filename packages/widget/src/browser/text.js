// Visible words in the browser. The served script carries __ER_TEXT__, the
// widget's keys resolved from the strings table by the bundler at serve time; tests set
// it on globalThis. An unknown key is a programming error.

/**
 * @param {string} key
 * @param {Record<string, string|number>} [params]
 * @returns {string}
 */
export function t(key, params) {
  // @ts-ignore __ER_TEXT__ is a constant of the served bundle (or of the test's globalThis).
  const table = /** @type {Record<string,string>} */ (__ER_TEXT__);
  const text = table[key];
  if (typeof text !== 'string') throw new Error('widget text: ' + key);
  if (!params) return text;
  return text.replace(/\{([a-zA-Z0-9_-]+)\}/g, (m, name) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : m);
}
