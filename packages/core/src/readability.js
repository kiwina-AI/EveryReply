// The readability check of a learn: listing addresses is not reading pages.
// Interior pages are sampled (six, spread evenly) and read concurrently.
import { t, tn } from './strings.js';
import { failureSentence } from './read-failure.js';
import { codeOf, READ_CODES } from './read-error.js';
import { tryUrl } from './scope.js';
import { THIN_CATALOGUE } from './catalogue.js';

export const PROBE_COUNT = 6;

/** Six indexes spread evenly across n items, duplicates removed. @param {number} n */
export function probeIndexes(n) {
  if (n <= 0) return [];
  const out = new Set();
  for (let k = 0; k < PROBE_COUNT; k++) out.add(Math.round((k * (n - 1)) / (PROBE_COUNT - 1)));
  return [...out];
}

/** @param {string} url */
function isInterior(url) {
  const u = tryUrl(url);
  return Boolean(u) && u.pathname !== '' && u.pathname !== '/';
}

/**
 * Probe whether the catalogue's pages can be read.
 * @param {{url:string}[]} entries
 * @param {{readText:(url:string) => Promise<string>, enrichedAny:boolean}} deps
 *   readText fails (ReadError) or returns the page's extracted text
 * @returns {Promise<{readable:boolean, probed:'interior'|'single'|'enrichment'|'none', failure:any, url:string|null}>}
 */
export async function probeReadability(entries, { readText, enrichedAny }) {
  const interior = entries.filter((e) => isInterior(e.url));
  if (interior.length > 0) {
    const picks = probeIndexes(interior.length).map((i) => interior[i].url);
    const results = await Promise.all(picks.map(async (url) => {
      try { return { url, text: await readText(url), failure: null }; } catch (err) { return { url, text: '', failure: err }; }
    }));
    if (results.some((r) => r.text !== '')) return { readable: true, probed: 'interior', failure: null, url: null };
    return { readable: false, probed: 'interior', failure: results[0].failure, url: results[0].url };
  }
  if (enrichedAny) return { readable: true, probed: 'enrichment', failure: null, url: null };
  if (entries.length === 0) return { readable: false, probed: 'none', failure: null, url: null };
  const url = entries[0].url;
  try {
    const text = await readText(url);
    return { readable: text !== '', probed: 'single', failure: null, url };
  } catch (err) {
    return { readable: false, probed: 'single', failure: err, url };
  }
}

/**
 * The warning a learn returns: unreadable outranks thin; null otherwise.
 * @param {{readable:boolean, probed:string, failure:any, url:string|null}} probe
 * @param {number} count catalogue size
 * @returns {{warning:string|null, code:'site_unreachable'|null}}
 */
export function learnWarning(probe, count) {
  if (!probe.readable) {
    if (probe.probed === 'none') return { warning: t('api.tenants.readability.no-pages'), code: 'site_unreachable' };
    const f = probe.failure;
    const cause = !f || codeOf(f) === READ_CODES.EMPTY_BODY
      ? t('api.tenants.readability.no-text', { url: probe.url })
      : failureSentence(f, probe.url);
    const key = probe.probed === 'interior' ? 'api.tenants.readability.interior-refused' : 'api.tenants.readability.unreadable';
    return { warning: t(key, { cause }), code: 'site_unreachable' };
  }
  if (count <= THIN_CATALOGUE) return { warning: tn('api.tenants.thin-index', count), code: null };
  return { warning: null, code: null };
}
