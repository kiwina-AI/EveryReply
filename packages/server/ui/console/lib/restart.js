// The restart of the server from the console: ask for it, then wait until
// a process started after the request answers, and report that it is back.
import { api } from './net.js';

/**
 * @param {{onBack:(version:string) => void, onTimeout:() => void, onRefused:(message:string) => void}} o
 * @param {number} [waitMs]
 */
export async function restartServer(o, waitMs = 60000) {
  const asked = Date.now();
  try { await api('/api/system/restart', { method: 'POST' }); } catch (err) { o.onRefused(err.message); return; }
  const deadline = asked + waitMs;
  const poll = async () => {
    try {
      const sys = await api('/api/system');
      // A process that started after the request is the new one.
      if (Number.isFinite(sys.uptime_s) && sys.uptime_s * 1000 <= Date.now() - asked) { o.onBack(sys.version); return; }
    } catch (err) {
      if (err?.status === 401) { location.reload(); return; } // the session did not survive; sign in again
    }
    if (Date.now() > deadline) o.onTimeout(); else setTimeout(poll, 1000);
  };
  setTimeout(poll, 1000);
}
