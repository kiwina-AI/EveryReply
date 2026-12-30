// The person's last input time, shared by every console tab. The tab's
// reading is the later of its own figure and the shared one; storage that
// refuses leaves the tab on its own figure.
const KEY = 'er_last_activity';
let own = Date.now();
let lastWrite = 0;
let told = Date.now();

/** Strict decimal parse of a stored figure; anything else is absent. */
export function storedNumber(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw !== null && /^\d{1,16}$/.test(raw) ? parseInt(raw, 10) : null;
  } catch (err) { return null; /* storage refused: the tab uses its own figure */ }
}

export function lastSeen() { return Math.max(own, storedNumber(KEY) ?? 0); }

/** Milliseconds since the person last used any console window, never negative. */
export function idleMs() { return Math.max(0, Date.now() - lastSeen()); }

/** Records input now and shares it at most once per second. */
export function touch(now = Date.now()) {
  own = Math.max(own, now);
  if (now - lastWrite < 1000) return;
  lastWrite = now;
  try { localStorage.setItem(KEY, String(own)); } catch (err) { lastWrite = now; /* storage refused */ }
}

/** Called by the request wrapper: the server now knows activity up to here. */
export function noteTold() { told = lastSeen(); }

/** Activity the server has not been told about, in milliseconds. */
export function untold() { return lastSeen() - told; }
