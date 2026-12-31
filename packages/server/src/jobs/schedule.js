// Every background job runs through one timer: stopping it clears the timer and
// returns the run still in progress, so a shutdown waits for it before the store closes.

/**
 * @param {() => Promise<unknown>} run a pass of the job; its failure is the caller's to log
 * @param {number} ms @param {{repeat:boolean}} o
 * @returns {() => Promise<void>} stop
 */
export function scheduleJob(run, ms, o) {
  /** @type {Promise<void>|null} */
  let running = null;
  const tick = () => {
    if (running) return;
    running = Promise.resolve().then(run).then(() => undefined, () => undefined).finally(() => { running = null; });
  };
  const timer = o.repeat ? setInterval(tick, ms) : setTimeout(tick, ms);
  timer.unref();
  return () => {
    if (o.repeat) clearInterval(timer); else clearTimeout(timer);
    return running ?? Promise.resolve();
  };
}
