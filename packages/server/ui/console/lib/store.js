// The console's single state record. Every change goes through update(), and
// one render pass derives every control, readout and message from it.
export const state = {
  boot: 'pending',
  version: '',
  menuSize: 4,
  sites: /** @type {any[]} */ ([]),
  current: /** @type {string|null} */ (null),
  screen: 'site',
  llm: null,
  me: null,
  options: null,
  idleWarning: false,
  screens: /** @type {Record<string, any>} */ ({}),
  ui: /** @type {Record<string, any>} */ ({ navOpen: false, groups: { website: true, admin: true } }),
  signin: /** @type {any} */ ({}),
};

const renderers = new Set();
let queued = false;

/** Registers a render pass run after every change. */
export function onChange(fn) { renderers.add(fn); }

/** Applies a change and schedules one render. */
export function update(fn = () => {}) {
  fn(state);
  if (queued) return;
  queued = true;
  queueMicrotask(() => { queued = false; for (const r of renderers) r(state); });
}

/** The open site's record, or null. */
export function currentSite(s = state) { return s.sites.find((x) => x.id === s.current) || null; }
