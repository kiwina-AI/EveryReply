// Invisible visitor verification.
// One attempt in flight, a 30 s pause after any failure, the credential
// reused until 30 s before expiry, and never more than WAIT_MS of waiting.
import { postJson } from './net.js';

export const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
export const WAIT_MS = 2500;
export const CHALLENGE_MS = 15000;
export const PAUSE_MS = 30000;

/**
 * @param {{sitekey:string, passUrl:string, doc?:Document, now?:()=>number}} o
 */
export function createVerifier(o) {
  const doc = o.doc ?? document;
  const now = o.now ?? (() => Date.now());
  let pass = '';
  let expiresAt = 0;
  let failedAt = 0;
  /** @type {Promise<string>|null} */
  let inflight = null;
  /** @type {Promise<any>|null} */
  let loading = null;

  function loadScript() {
    const w = /** @type {any} */ (doc.defaultView);
    if (w && w.turnstile) return Promise.resolve(w.turnstile);
    if (loading) return loading;
    const s = doc.createElement('script');
    const p = new Promise((resolve, reject) => {
      s.onload = () => (w && w.turnstile ? resolve(w.turnstile) : reject(new Error('unavailable')));
      s.onerror = () => reject(new Error('unavailable'));
    });
    s.src = SCRIPT_URL;
    s.async = true;
    doc.head.appendChild(s);
    // A failed load is forgotten so the next attempt loads the script again.
    p.catch(() => { s.remove(); loading = null; });
    loading = p;
    return p;
  }

  /** @returns {Promise<string>} a token, or rejects with the failure code as message */
  async function challenge() {
    const ts = await loadScript();
    const box = doc.createElement('div');
    box.setAttribute('aria-hidden', 'true');
    for (const [k, v] of [['position', 'fixed'], ['left', '-9999px'], ['top', '0'], ['width', '300px'],
      ['height', '65px'], ['pointer-events', 'none']]) box.style.setProperty(k, v);
    doc.body.appendChild(box);
    let id = null;
    /** @type {any} */
    let timer = null;
    try {
      return await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), CHALLENGE_MS);
        id = ts.render(box, {
          sitekey: o.sitekey,
          callback: (token) => { clearTimeout(timer); resolve(String(token)); },
          'error-callback': (code) => { clearTimeout(timer); reject(new Error(String(code || 'error'))); },
        });
      });
    } finally {
      // The timer ends with the challenge on every path, a render that throws included.
      clearTimeout(timer);
      try { if (id !== null) ts.remove(id); } catch { /* The challenge script may already be gone. */ }
      box.remove();
    }
  }

  async function attempt() {
    let token;
    try {
      token = await challenge();
    } catch (err) {
      // The challenge could not run: report it, never shown, never retried.
      const code = String(err && err.message || 'error').replace(/[^A-Za-z0-9-]/g, '').slice(0, 20) || 'error';
      postJson(o.passUrl, { error_code: code });
      failedAt = now();
      return '';
    }
    const reply = await postJson(o.passUrl, { token });
    const body = reply.ok ? reply.body : null;
    if (body && typeof body.pass === 'string' && body.pass) {
      pass = body.pass;
      expiresAt = Number(body.expires_at) || 0;
      return pass;
    }
    failedAt = now();
    return '';
  }

  function held() {
    return pass && expiresAt * 1000 - 30000 > now() ? pass : '';
  }

  /** Starts an attempt unless one runs, a credential is held, or the pause is on. */
  function start() {
    if (held() || inflight) return inflight;
    if (failedAt && now() - failedAt < PAUSE_MS) return null;
    inflight = attempt().finally(() => { inflight = null; });
    return inflight;
  }

  return {
    start,
    /** A credential within waitMs, or '' (the request is then sent without one). */
    async get(waitMs = WAIT_MS) {
      const h = held();
      if (h) return h;
      const p = start();
      if (!p) return '';
      // The wait's timer ends with the race: none is left behind for the page's life.
      let timer;
      return Promise.race([p, new Promise((r) => { timer = setTimeout(() => r(''), waitMs); })]).finally(() => clearTimeout(timer));
    },
    discard() { pass = ''; expiresAt = 0; },
  };
}
