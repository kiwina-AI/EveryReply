// The console's one request wrapper and the only caller of fetch. Every
// same-origin request carries X-ER-Idle; identical concurrent GETs are shared
// and a bare 429 is retried once after Retry-After clamped to 1-12 s.
import { idleMs, noteTold } from './activity.js';
import { t } from './t.js';
import { outlivesPage } from './leaving.js';

let unauthenticated = () => {};
const inflight = new Map();

/** Installs what a mid-session 401 does (the console returns to sign-in). */
export function onUnauthenticated(fn) { unauthenticated = fn; }

const sameOrigin = (path) => path.startsWith('/') && !path.startsWith('//');

/** @param {string} path @param {RequestInit} [opts] */
export function request(path, opts = {}) {
  const headers = new Headers(opts.headers || {});
  if (sameOrigin(path) && !headers.has('X-ER-Idle')) {
    headers.set('X-ER-Idle', String(idleMs()));
    noteTold();
  }
  return fetch(path, { ...opts, headers, credentials: 'same-origin', keepalive: outlivesPage(opts) });
}

export class ApiError extends Error {
  constructor(message, status, body) { super(message); this.status = status; this.body = body; }
}

function messageFor(status, body) {
  if (body && typeof body.error === 'string' && body.error) return t('console.error.server-message', { error: body.error });
  if ([429, 502, 503, 504].includes(status)) return t(`console.error.http-${status}`);
  return t('console.error.http-generic', { status });
}

async function once(path, opts, retried) {
  let res;
  try { res = await request(path, opts); } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(t('console.common.not-responding'), 0, null);
  }
  let body = null;
  const text = await res.text();
  try { body = text ? JSON.parse(text) : null; } catch (err) { body = null; /* not JSON: status decides */ }
  if (res.status === 429 && !retried && !(body && body.error)) {
    const wait = Math.min(12, Math.max(1, parseInt(res.headers.get('Retry-After') || '1', 10) || 1));
    await new Promise((r) => setTimeout(r, wait * 1000));
    return once(path, opts, true);
  }
  // A credential refused (a wrong current password) is the form's to show; only a
  // session that is gone returns the console to sign-in.
  if (res.status === 401 && opts.auth !== false && body?.code !== 'bad_credentials') unauthenticated();
  if (!res.ok) throw new ApiError(messageFor(res.status, body), res.status, body);
  return body;
}

/**
 * JSON request. `body` objects are sent as JSON. `auth: false` keeps a 401
 * from returning the console to sign-in (the sign-in form itself).
 * @param {string} path @param {any} [opts]
 */
export function api(path, opts = {}) {
  const o = { ...opts, method: opts.method || 'GET' };
  if (o.body !== undefined && typeof o.body !== 'string' && !(o.body instanceof FormData)) {
    o.headers = { 'Content-Type': 'application/json', ...(o.headers || {}) };
    o.body = JSON.stringify(o.body);
  }
  if (o.method !== 'GET' || o.signal) return once(path, o, false);
  // Shared only between requests that would be sent alike: the sign-in form's (auth: false) stands apart.
  const k = (o.auth === false ? 'open\u0000' : 'auth\u0000') + path;
  if (!inflight.has(k)) inflight.set(k, once(path, o, false).finally(() => inflight.delete(k)));
  return inflight.get(k);
}
