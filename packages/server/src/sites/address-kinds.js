// The per-site address classification (setting site_address_kinds, a JSON map
// host -> 'public' | 'private'). The guard reads it synchronously; writes are
// serialised so two classifications never overwrite each other.
import { safeMap } from '../../../core/src/ids.js';
import { tryUrl } from '../../../core/src/scope.js';

export const SETTING = 'site_address_kinds';
const KINDS = new Set(['public', 'private']);

/** Parse the stored map; anything malformed reads as empty. @param {unknown} raw */
export function parseKinds(raw) {
  const out = safeMap();
  if (typeof raw !== 'string' || raw === '') return out;
  let v;
  try { v = JSON.parse(raw); } catch { return out; /* a malformed setting holds no classification */ }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, kind] of Object.entries(v)) if (typeof k === 'string' && KINDS.has(kind)) out[k.toLowerCase()] = kind;
  return out;
}

/** The host a site's address names, lower-cased, or null. @param {string} siteUrl */
export function hostOf(siteUrl) {
  const u = tryUrl(siteUrl);
  return u ? u.hostname.toLowerCase() : null;
}

/**
 * @param {{store:import('../store/interface.js').Store}} d
 */
export function createAddressKinds({ store }) {
  let map = safeMap();
  let loaded = false;
  let chain = Promise.resolve();

  async function load() {
    map = parseKinds((await store.getSettings())[SETTING]);
    loaded = true;
  }

  /** @param {string} host */
  function kindOf(host) { return map[String(host).toLowerCase()]; }

  /**
   * Classify a host with the guard and remember it; a host that does not
   * resolve is left unclassified (retried at its next read).
   * @param {string} host @param {(h:string) => Promise<'public'|'private'|null>} classify
   */
  function classify(host, classify) {
    const h = String(host).toLowerCase();
    const run = chain.then(async () => {
      if (!loaded) await load();
      const kind = await classify(h);
      if (!kind) return null;
      const stored = parseKinds((await store.getSettings())[SETTING]);
      stored[h] = kind;
      await store.patchSettings({ [SETTING]: JSON.stringify(stored) });
      map = stored;
      return kind;
    });
    chain = run.then(() => undefined, () => undefined);
    return run;
  }

  return { load, kindOf, classify, get loaded() { return loaded; } };
}
