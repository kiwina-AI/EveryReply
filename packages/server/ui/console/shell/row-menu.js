// The row menu shared by Website pages and Curated answers. At
// most one is open: state.ui.menu holds its id. A document click closes it;
// the sheet opens upward through CSS when the row is the last in its list.
import { html, nothing } from '../lib/lit.js';
import { update } from '../lib/store.js';
import { t } from '../lib/t.js';

document.addEventListener('click', (e) => {
  if (!(e.target instanceof Element) || !e.target.closest('.wpmenu')) update((s) => { if (s.ui.menu) s.ui.menu = null; });
});

/**
 * @param {any} s state
 * @param {string} id unique per row
 * @param {string} label aria-label of the dots button
 * @param {{label: string, act: () => void, bad?: boolean, disabled?: boolean, title?: string}[]} items
 * @param {{cls?: string, up?: boolean, glyph?: string}} [o] glyph: the dots, from the caller's string
 */
export function rowMenu(s, id, label, items, o = {}) {
  const open = s.ui.menu === id;
  const toggle = () => update((x) => { x.ui.menu = open ? null : id; });
  const run = (item) => { update((x) => { x.ui.menu = null; }); item.act(); };
  return html`<div class="wpmenu ${o.cls || ''}"><button type="button" class="wpdots" aria-label=${label} aria-expanded=${open ? 'true' : 'false'} @click=${toggle}>${o.glyph ?? t('console.pages.row.menu.icon')}</button>
    <div class="wpsheet ${o.up ? 'up' : ''}" ?hidden=${!open}>${items.map((it) => html`<button type="button" class=${it.bad ? 'bad' : ''}
      ?disabled=${!!it.disabled} title=${it.title || nothing} @click=${() => run(it)}>${it.label}</button>`)}</div></div>`;
}
