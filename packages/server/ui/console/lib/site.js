// forSite(): the one scope every site-scoped request, save and paint goes
// through. It is captured when the work starts; nothing reads the open
// site after an await. setCurrent() is the only way the open site changes.
import { state, update } from './store.js';
import { api } from './net.js';

let generation = 0;
let abort = new AbortController();
let onChange = () => {};

/** Installs what a change of the open site starts (the screen in view loads again). */
export function onSiteChange(fn) { onChange = fn; }

export function setCurrent(id) {
  if (id === state.current) return;
  generation += 1;
  abort.abort();
  abort = new AbortController();
  update((s) => { s.current = id; s.screens = {}; s.ui.tryTurns = []; s.ui.menu = null; });
  onChange();
}

/**
 * A read is stopped when another site is opened; a change, once sent, always
 * completes: a request that changes something carries no abort signal.
 * @param {any} opts @param {AbortSignal} signal
 */
function stoppable(opts, signal) {
  const method = String(opts.method || 'GET').toUpperCase();
  return method === 'GET' || method === 'HEAD' ? { ...opts, signal } : opts;
}

export function forSite() {
  const site = state.current;
  const gen = generation;
  const signal = abort.signal;
  const live = () => site === state.current && gen === generation;
  return {
    site,
    live,
    signal,
    /** Request under this site: '/api/tenants/<id>' + path. */
    api: (path, opts = {}) => api('/api/tenants/' + encodeURIComponent(site) + path, stoppable(opts, signal)),
    /** Any other request; a read is still stopped when the site changes. */
    call: (path, opts = {}) => api(path, stoppable(opts, signal)),
    /** Draws only for the site still open. */
    paint: (fn) => { if (live()) update(fn); },
    /** The same scope with requests a change of the open site does not stop (a save already typed). */
    lasting: () => ({
      site, live, signal: undefined, paint: (fn) => { if (live()) update(fn); },
      api: (path, opts = {}) => api('/api/tenants/' + encodeURIComponent(site) + path, opts),
      call: (path, opts = {}) => api(path, opts),
    }),
  };
}
