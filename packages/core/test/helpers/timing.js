// A bound on time holds when one of a few attempts meets it. A machine busy with other work
// slows an attempt now and then; work that truly grows past the bound misses on every attempt.
export const TIMING_ATTEMPTS = 4;

/** Milliseconds one call takes. @param {() => unknown} run */
export function timed(run) {
  const started = performance.now();
  run();
  return performance.now() - started;
}

/** Milliseconds one awaited call takes. @param {() => Promise<unknown>} run */
export async function timedAsync(run) {
  const started = performance.now();
  await run();
  return performance.now() - started;
}

/**
 * The empty text when one attempt meets the bound, or the last attempt's account of its miss.
 * @param {() => string} attempt the empty text when the bound is met, otherwise what was measured
 */
export function meetsBound(attempt, attempts = TIMING_ATTEMPTS) {
  let missed = '';
  for (let i = 0; i < attempts; i++) {
    missed = attempt();
    if (missed === '') return '';
  }
  return missed;
}

/** meetsBound for an attempt that awaits. @param {() => Promise<string>} attempt */
export async function meetsBoundAsync(attempt, attempts = TIMING_ATTEMPTS) {
  let missed = '';
  for (let i = 0; i < attempts; i++) {
    missed = await attempt();
    if (missed === '') return '';
  }
  return missed;
}
