// The console restart: once the reply has been completely sent, the server stops
// accepting connections, finishes in-flight requests and exits 0; after 3,000 ms
// it exits 0 regardless. The supervisor starts it again.
export const RESTART_DEADLINE_MS = 3000;

/** @param {{exit?:(code:number)=>void, deadlineMs?:number}} [o] */
export function createRestart(o = {}) {
  const exit = o.exit ?? ((code) => process.exit(code));
  const deadline = o.deadlineMs ?? RESTART_DEADLINE_MS;
  let started = false;
  return {
    /**
     * Arrange the restart after this reply has finished.
     * @param {{close:() => Promise<unknown>}} app @param {import('node:http').ServerResponse} raw
     */
    after(app, raw) {
      raw.once('finish', () => {
        if (started) return;
        started = true;
        let done = false;
        const end = () => { if (!done) { done = true; exit(0); } };
        setTimeout(end, deadline).unref();
        app.close().then(end, end);
      });
    },
    get started() { return started; },
  };
}
