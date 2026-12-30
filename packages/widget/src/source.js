// The widget source, built once per process and kept in memory. A failed
// build is not cached: the next request tries again. Node reads the module files;
// the Worker passes its own readText (text bundled by esbuild).
import { bundleWidget } from './bundle.js';
import { t } from '../../core/src/strings.js';

export const ENTRY_URL = new URL('./browser/entry.js', import.meta.url).href;

/** @type {Promise<string>|null} */
let cached = null;

async function nodeReadText(url) {
  const { readFile } = await import('node:fs/promises');
  return readFile(new URL(url), 'utf8');
}

/**
 * @param {{readText?: (url: string) => Promise<string>, fresh?: boolean}} [opts]
 * @returns {Promise<string>}
 */
export function loadWidgetSource(opts = {}) {
  if (cached && !opts.fresh) return cached;
  const p = bundleWidget(ENTRY_URL, opts.readText ?? nodeReadText, t);
  cached = p;
  p.catch(() => { if (cached === p) cached = null; });
  return p;
}
