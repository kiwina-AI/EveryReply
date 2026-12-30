// Idle sign-out. renewActivity is the only place activity moves and the
// only writer of the in-memory record that tickets consult through holderActive.
// Only a request carrying X-ER-Idle counts as activity.

export const GRACE_MS = 60000;
const RENEW_STEP_S = 15;

/**
 * @param {{defaultMs:number, readStoredMinutes:()=>Promise<unknown>, now?:()=>number}} o
 */
export function createActivity(o) {
  const now = o.now ?? Date.now;
  /** @type {Map<string, number>} last activity in ms per administrator */
  const record = new Map();
  let cached = null;

  /** The idle period in force, in ms; held up to 5 s; 0 means off. */
  async function periodMs() {
    if (cached && now() - cached.at < 5000) return cached.ms;
    const ms = minutesToMs(await o.readStoredMinutes(), o.defaultMs);
    cached = { at: now(), ms };
    return ms;
  }

  function forgetPeriod() { cached = null; }

  /** True when the period is off or the session's figure is within period plus grace. */
  function fresh(lastMs, period) {
    return period <= 1000 || now() - lastMs <= period + GRACE_MS;
  }

  /**
   * Apply the activity rule to a verified session. Returns the new figure (s)
   * and whether the cookie should be re-issued.
   */
  function renewActivity(session, idleHeader) {
    let act = session.act;
    const away = parseIdle(idleHeader);
    if (away !== null) {
      const nowS = Math.floor(now() / 1000);
      act = Math.min(nowS, Math.max(session.act, nowS - Math.floor(away / 1000)));
    }
    // The record never moves backwards: a cookie signed earlier (another tab) leaves it as it is.
    record.set(session.uid, Math.max(record.get(session.uid) ?? 0, act * 1000));
    return { act, reissue: away !== null && act - session.act >= RENEW_STEP_S };
  }

  /** Whether tickets of this administrator may be honoured now. */
  async function holderActive(uid) {
    const period = await periodMs();
    if (period <= 1000) return true;
    const last = record.get(uid);
    return last !== undefined && fresh(last, period);
  }

  function forget(uid) { record.delete(uid); }

  return { periodMs, forgetPeriod, fresh, renewActivity, holderActive, forget };
}

/** X-ER-Idle: milliseconds since input; absent or unreadable is not activity. */
export function parseIdle(v) {
  if (typeof v !== 'string' || !/^\s*\d+(\.\d+)?\s*$/.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Stored minutes (0..1440) override the default; unreadable stored values are ignored. */
export function minutesToMs(stored, defaultMs) {
  if (stored === null || stored === undefined) return defaultMs;
  const text = String(stored).trim();
  if (text === '') return defaultMs;
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0) return defaultMs;
  if (n === 0) return 0;
  return Math.min(1440, Math.max(1, Math.floor(n))) * 60000;
}
