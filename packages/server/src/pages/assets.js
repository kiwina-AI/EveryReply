// What the server-rendered pages embed: the one base stylesheet, the
// brand marks and the Preview toolbar icons, read once from packages/server/ui,
// where they are kept as the product ships them. Pages are self-contained,
// so every one of these is inlined, never linked.
import { readFileSync } from 'node:fs';

const UI = new URL('../../ui/', import.meta.url);
const read = (path) => readFileSync(new URL(path, UI), 'utf8');

/** The base stylesheet every server-rendered page starts with. */
export const BASE_CSS = read('base.css').replace(/\/\*[\s\S]*?\*\//g, '').trim();

/** The Kiwina mark as a data address (favicon and the setup page header). */
export const KIWINA_MARK = 'data:image/png;base64,' + readFileSync(new URL('assets/brand/kiwina-mark-44.png', UI)).toString('base64');

/** Provider marks for the sign-up buttons, keyed by provider id. */
export const BRAND_MARKS = Object.freeze({
  google: read('assets/brand/google-mark.svg').trim(),
  microsoft: read('assets/brand/microsoft-mark.svg').trim(),
});

/** Preview toolbar icons, keyed by control. */
export const PREVIEW_ICONS = Object.freeze({
  desktop: read('assets/icons/preview-device-desktop.svg').trim(),
  tablet: read('assets/icons/preview-device-tablet.svg').trim(),
  mobile: read('assets/icons/preview-device-mobile.svg').trim(),
  rotate: read('assets/icons/preview-rotate.svg').trim(),
  reload: read('assets/icons/preview-reload.svg').trim(),
  newtab: read('assets/icons/preview-open-in-tab.svg').trim(),
});

/**
 * The text of a browser script kept under src/browser, inlined into a page:
 * its leading comment lines are dropped and the configuration object takes the
 * place of the marker `/*CONFIG*\/{}`.
 * @param {string} name @param {string} configJson already escaped for a script element
 */
export function browserScript(name, configJson) {
  const text = readFileSync(new URL(`../browser/${name}`, import.meta.url), 'utf8').replace(/^(\/\/[^\n]*\n)+/, '').trim();
  if (!text.includes(MARKER)) throw new Error(`pages: ${name} has no configuration marker`);
  return text.split(MARKER).join(configJson);
}
const MARKER = '/*CONFIG*/{}';
