// Crawl-delay spacing per origin (obey mode). Spacing is a rate: a visitor's
// read is served before background reads; each lane waits at most its limit.
import { ReadError, READ_CODES } from './read-error.js';

export const MAX_CRAWL_DELAY_S = 30;
export const LANE_WAIT_MS = Object.freeze({ visitor: 8000, background: 120000 });
const MAX_ORIGINS = 5000;

/**
 * @param {{now?:() => number, setTimer?:(fn:() => void, ms:number) => any, clearTimer?:(h:any) => void}} [clock]
 */
export function createSpacer(clock = {}) {
  const now = clock.now ?? Date.now;
  const setTimer = clock.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = clock.clearTimer ?? ((h) => clearTimeout(h));
  /** @type {Map<string, {last:number, waiting:any[], timer:any}>} */
  const origins = new Map();

  function slot(origin) {
    let s = origins.get(origin);
    if (!s) {
      s = { last: -Infinity, waiting: [], timer: null };
      origins.set(origin, s);
      if (origins.size > MAX_ORIGINS) {
        for (const [k, v] of origins) {
          if (origins.size <= MAX_ORIGINS) break;
          if (v.waiting.length === 0 && k !== origin) origins.delete(k);
        }
      }
    }
    return s;
  }

  function pump(origin) {
    const s = origins.get(origin);
    if (!s || s.timer) return;
    s.waiting.sort((a, b) => (a.rank - b.rank) || (a.seq - b.seq));
    const head = s.waiting[0];
    if (!head) return;
    const due = s.last + head.delayMs - now();
    if (due <= 0) {
      s.waiting.shift();
      s.last = now();
      clearTimer(head.expiry);
      head.resolve();
      pump(origin);
      return;
    }
    s.timer = setTimer(() => { s.timer = null; pump(origin); }, due);
  }

  let seq = 0;
  /**
   * Wait for this origin's next turn.
   * @param {string} origin @param {number} delayMs @param {'visitor'|'background'} lane
   */
  function wait(origin, delayMs, lane = 'background') {
    const limit = LANE_WAIT_MS[lane] ?? LANE_WAIT_MS.background;
    const s = slot(origin);
    // No delay and nobody waiting: the turn is now. With others waiting, it takes its place in the queue,
    // and never moves the turn of the one at its head.
    if (delayMs <= 0 && s.waiting.length === 0 && !s.timer) { s.last = now(); return Promise.resolve(); }
    return new Promise((resolve, reject) => {
      const entry = { rank: lane === 'visitor' ? 0 : 1, seq: seq++, delayMs, resolve, expiry: null };
      entry.expiry = setTimer(() => {
        const i = s.waiting.indexOf(entry);
        if (i >= 0) s.waiting.splice(i, 1);
        // The next read in the queue is judged at once: its turn never waits on a timer set for the read that left.
        if (i === 0 && s.timer) { clearTimer(s.timer); s.timer = null; pump(origin); }
        reject(new ReadError(READ_CODES.CRAWL_DELAY_WAIT, { seconds: delayMs / 1000, limit: limit / 1000 }));
      }, limit);
      s.waiting.push(entry);
      if (s.timer) { clearTimer(s.timer); s.timer = null; }
      pump(origin);
    });
  }

  return { wait };
}
