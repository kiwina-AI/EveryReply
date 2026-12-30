// Icons are the files in /ui/assets/icons, drawn inline so they take the
// surrounding colour. Each file is fetched once through the request wrapper;
// a render that finds one missing asks for a repaint when it arrives.
import { unsafeHTML, html } from './lit.js';
import { request } from './net.js';
import { update } from './store.js';

const cache = new Map();
const pending = new Set();
let waiting = 0;

/** Resolves when every icon asked for so far has arrived. */
export function iconsSettled() { return waiting === 0; }

function load(name) {
  if (pending.has(name)) return;
  pending.add(name);
  waiting += 1;
  request(`/ui/assets/icons/${name}.svg`).then((r) => r.text()).then((text) => {
    cache.set(name, text.trim());
  }).catch(() => cache.set(name, '')).finally(() => { waiting -= 1; update(); });
}

/**
 * @param {string} name file name without .svg
 * @param {{size?: number}} [o] size overrides width and height
 */
export function icon(name, o = {}) {
  const svg = cache.get(name);
  if (svg === undefined) { load(name); return html`<span class="ico-wait" style=${o.size ? `width:${o.size}px;height:${o.size}px` : ''}></span>`; }
  let out = svg;
  // Only a whole number of pixels is written into the markup: nothing a caller passes becomes markup.
  const size = Number.isInteger(o.size) && o.size > 0 ? o.size : 0;
  if (size) out = out.replace(/\swidth="[^"]*"/, () => ` width="${size}"`).replace(/\sheight="[^"]*"/, () => ` height="${size}"`);
  return unsafeHTML(out);
}

/** Preloads icons, for a first paint with every glyph in place. */
export function preload(names) { names.forEach(load); }

/** The raw markup of an icon file, or '' until it has arrived. */
export function iconMarkup(name) {
  const svg = cache.get(name);
  if (svg === undefined) load(name);
  return svg || '';
}
