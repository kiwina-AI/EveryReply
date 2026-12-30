// The Server Address service: the System screen's save, the view, and the
// dismissal sweep. The decision itself is config/server-address.js; every
// change is handed to onChange so ctx.serverAddress follows at once.
import { RAW_OVER_MAX, addressRow, needsAttention, resolveAddress, lockedBy } from '../config/server-address.js';
import { cutText } from '../../../core/src/cut.js';
import { createSiteLocks } from '../sites/site-write.js';

export { originOf } from '../config/server-address.js';

/**
 * @param {{env:Record<string,any>, settingsFile:ReturnType<import('../config/settings-file.js').createSettingsFile>,
 *   store:import('../store/interface.js').Store, onChange?:(origin:string|null)=>void}} d
 */
export function createPublicUrl(d) {
  // Saves run one at a time: the address in memory always follows the last one stored.
  const { withSiteLock: inTurn } = createSiteLocks();
  const state = { raw: typeof d.env.PUBLIC_URL === 'string' ? d.env.PUBLIC_URL : '', saved: null, over: null, dismissed: null, loaded: false };
  const locked = () => lockedBy(d.env);
  const resolved = () => resolveAddress({ raw: state.raw, locked: locked(), saved: state.saved, over: state.over });

  /** Read the saved address and the dismissed row from the store (start-up step 15). */
  async function load() {
    const s = await d.store.getSettings();
    state.saved = s.public_url ?? null;
    state.over = s.public_url_over ?? null;
    state.dismissed = s.public_url_dismissed ?? null;
    // A configuration value changed since the save has put the configuration in
    // force; the save is forgotten, and a later return to the old value keeps it.
    // The value saved over is stored cut to its bound: it is compared the same way, by the one rule.
    if (state.saved !== null && state.raw !== '' && cutText(state.raw, RAW_OVER_MAX) !== (state.over ?? '')) {
      await d.store.patchSettings({ public_url: null, public_url_over: null });
      state.saved = null; state.over = null;
    } else if (state.saved !== null && state.raw === '' && state.over !== null) {
      // A configuration value removed is a change too: setting one again later is newer than the save.
      await d.store.patchSettings({ public_url_over: null });
      state.over = null;
    }
    state.loaded = true;
    d.onChange?.(resolved().origin);
  }
  async function ready() { if (!state.loaded) await load(); }

  /** Forget a dismissal that no longer names the live row. */
  async function sweep() {
    await ready();
    const row = addressRow(resolved().origin);
    if (state.dismissed !== null && state.dismissed !== row.key) {
      await d.store.patchSettings({ public_url_dismissed: null });
      state.dismissed = null;
    }
  }

  async function view() {
    await ready();
    const r = resolved();
    const row = addressRow(r.origin);
    const alert = row.key && state.dismissed === row.key ? '' : row.level;
    return { public_url: r.origin ?? '', public_url_locked: r.locked, public_url_warn: needsAttention(r.origin), public_url_alert: alert };
  }

  /**
   * Save an origin from the System screen. Returns 'locked' when the
   * configuration holds it, else the file outcome (ok, no_file or a failure).
   * @param {string} origin @param {{warn:Function}} log
   * @returns {Promise<string>}
   */
  function save(origin, log) { return /** @type {Promise<string>} */ (inTurn('public-url', () => saveNow(origin, log))); }

  /** @param {string} origin @param {{warn:Function}} log */
  async function saveNow(origin, log) {
    await ready();
    if (resolved().locked) return 'locked';
    const over = state.raw === '' ? null : cutText(state.raw, RAW_OVER_MAX);
    await d.store.patchSettings({ public_url: origin, public_url_over: over });
    state.saved = origin; state.over = over;
    const w = await d.settingsFile.write({ PUBLIC_URL: origin });
    if (w.ok) {
      // The file now holds the saved address: a later edit of the file is measured from it.
      state.raw = origin;
      state.over = cutText(origin, RAW_OVER_MAX);
      await d.store.patchSettings({ public_url_over: state.over });
    }
    else if (w.code !== 'no_file') log.warn({ code: w.code }, 'env file not written');
    d.onChange?.(resolved().origin);
    await sweep();
    return w.ok ? 'ok' : w.code;
  }

  return {
    load, view, save, sweep,
    /** The Server Address in force, or null (synchronous, for links leaving the server). */
    origin() { return resolved().origin; },
    /** A dismissal written by the Overview; the next sweep forgets it when stale. */
    dismissed(key) { state.dismissed = key; },
  };
}
