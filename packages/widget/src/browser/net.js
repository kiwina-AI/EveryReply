// Every widget request goes through post(): aborted after 120000 ms
// and read as text, then parsed as JSON whatever the status, so a proxy's
// HTML page never reaches the visitor as a parse error.

export const REQUEST_TIMEOUT_MS = 120000;

/**
 * @typedef {{ok: true, status: number, body: any} | {ok: false, network: true}} Reply
 * body is null when the reply was not JSON.
 */

/**
 * @param {string} url
 * @param {BodyInit} body
 * @param {Record<string,string>} [headers]
 * @returns {Promise<Reply>}
 */
export async function post(url, body, headers) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: 'POST', body, headers, signal: ctl.signal, credentials: 'omit' });
    const text = await res.text();
    return { ok: true, status: res.status, body: parseObject(text) };
  } catch {
    // Network failure, abort on timeout, or a body that could not be read.
    return { ok: false, network: true };
  } finally {
    clearTimeout(timer);
  }
}

/** @param {string} url @param {object} data */
export function postJson(url, data) {
  return post(url, JSON.stringify(data), { 'Content-Type': 'application/json' });
}

/** JSON object or null; any other JSON value counts as not JSON. */
export function parseObject(text) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    // Not JSON: the caller shows its unreadable-reply sentence.
    return null;
  }
}
