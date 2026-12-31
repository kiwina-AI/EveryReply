// robots.txt per origin: fetched through the reader, cached 60 minutes (an
// unreachable result 60 seconds), at most 5,000 origins. A corrupt or unread
// file is "unreachable", never "no rules".
import { TtlMap } from './ttl-map.js';
import { ReadError, READ_CODES, codeOf, DNS_FAILURE_CODES } from './read-error.js';
import { readRobotsCapped } from './read-capped.js';
import { parseRobots, rulesFor } from './robots.js';

export const ROBOTS_TTL_MS = 60 * 60 * 1000;
export const ROBOTS_UNREACHABLE_TTL_MS = 60 * 1000;
const MAX_ORIGINS = 5000;

/** Network codes reported as themselves rather than as a robots.txt failure. */
export const PASS_THROUGH_CODES = Object.freeze(new Set([
  ...DNS_FAILURE_CODES, 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT', 'PRIVATE_ADDRESS', 'ETOOMANYREDIRECTS',
]));

/**
 * @typedef {{kind:'rules', rules:import('./robots.js').Rule[], delay:number|null, text:string, truncated:boolean}
 *   | {kind:'none', status:number}
 *   | {kind:'unreachable', code:string|null, status?:number}} RobotsState
 */

/**
 * Turn one robots.txt response into a state.
 * @param {{status:number, headers:{get(n:string):string|null}, body:any}} res
 * @returns {Promise<RobotsState>}
 */
export async function robotsStateOf(res) {
  if (res.status >= 200 && res.status <= 299) {
    try {
      const { text, truncated } = await readRobotsCapped(res.body);
      const { rules, delay } = rulesFor(parseRobots(text));
      return { kind: 'rules', rules, delay, text, truncated };
    } catch (err) {
      return { kind: 'unreachable', code: codeOf(err) };
    }
  }
  if (res.status === 429 || res.status >= 500) return { kind: 'unreachable', code: null, status: res.status };
  return { kind: 'none', status: res.status };
}

/**
 * @param {{load:(origin:string, consent:string) => Promise<RobotsState>, now?:() => number}} deps
 */
export function createRobotsCache({ load, now = Date.now }) {
  const cache = new TtlMap({ maxEntries: MAX_ORIGINS, now });
  /** @type {Map<string, Promise<RobotsState>>} */
  const inflight = new Map();

  /** @param {string} origin @param {string} consent @returns {Promise<RobotsState>} */
  async function get(origin, consent) {
    const key = consent + '|' + origin;
    const hit = cache.get(key);
    if (hit) return hit;
    const running = inflight.get(key);
    if (running) return running;
    const p = (async () => {
      /** @type {RobotsState} */
      let state;
      try {
        state = await load(origin, consent);
      } catch (err) {
        state = { kind: 'unreachable', code: codeOf(err) };
      }
      cache.set(key, state, state.kind === 'unreachable' ? ROBOTS_UNREACHABLE_TTL_MS : ROBOTS_TTL_MS);
      return state;
    })();
    inflight.set(key, p);
    try { return await p; } finally { inflight.delete(key); }
  }

  /**
   * The failure an unreachable robots.txt causes in obey mode.
   * @param {{code:string|null}} state @param {URL} url
   */
  function unreachableError(state, url) {
    if (state.code && PASS_THROUGH_CODES.has(state.code)) return new ReadError(state.code, { url: url.href });
    return new ReadError(READ_CODES.ROBOTS_UNREACHABLE, { url: url.href });
  }

  return { get, unreachableError, clear: () => cache.clear() };
}
