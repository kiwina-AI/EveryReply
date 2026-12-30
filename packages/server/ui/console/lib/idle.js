// The idle watchdog. Input anywhere is
// activity, shared across tabs; once a second the period, the warning and the
// sign-out are evaluated. The period comes only from the server.
import { touch, idleMs, untold, storedNumber } from './activity.js';
import { request } from './net.js';
import { state, update } from './store.js';

const PERIOD_KEY = 'er_idle_period';
const EVENTS = ['mousedown', 'mousemove', 'keydown', 'touchstart', 'wheel', 'scroll'];
let ownPeriod = 0;
let warnMs = 60000;
let started = false;
let leaving = false;

/** Stores the period in force (from /api/version, then /api/session-timeout). */
export function setPeriod(periodMs, warn) {
  ownPeriod = Number.isFinite(periodMs) && periodMs >= 0 ? periodMs : 0;
  if (Number.isFinite(warn) && warn >= 0) warnMs = warn;
  try { localStorage.setItem(PERIOD_KEY, String(Math.floor(ownPeriod))); } catch (err) { ownPeriod = Math.floor(ownPeriod); /* storage refused */ }
}

function period() { return storedNumber(PERIOD_KEY) ?? ownPeriod; }

function onInput() { if (!state.idleWarning) touch(); }

/** "Stay signed in" or Escape: activity now, close, tell the server. */
export function stay() {
  touch(Date.now());
  update((s) => { s.idleWarning = false; });
  request('/api/me').catch(() => null);
}

/** "Sign out" from the warning: log out, then the console path alone. */
export function signOutNow() {
  leaving = true;
  request('/api/logout', { method: 'POST' }).catch(() => null)
    .finally(() => location.assign(location.pathname));
}

function expire() {
  leaving = true;
  const hash = location.hash;
  request('/api/logout', { method: 'POST' }).catch(() => null)
    .finally(() => location.assign(location.pathname + '?signed_out=idle' + hash));
}

function tick() {
  if (leaving) return;
  const p = period();
  if (p <= 1000) { if (state.idleWarning) update((s) => { s.idleWarning = false; }); return; }
  const idle = idleMs();
  const lead = Math.min(warnMs, Math.floor(p / 2));
  if (idle >= p) { expire(); return; }
  if (untold() > 30000) request('/api/me').catch(() => null);
  const warn = idle >= p - lead;
  if (warn !== state.idleWarning) update((s) => { s.idleWarning = warn; });
}

export function startIdleWatch() {
  if (started) return;
  started = true;
  for (const e of EVENTS) addEventListener(e, onInput, { passive: true, capture: true });
  setInterval(tick, 1000);
}
