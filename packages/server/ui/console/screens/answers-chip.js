// The attachment chip of a curated answer: a picture
// thumbnail or a type label, the name (middle-truncated to 30 characters)
// and "type · size"; the empty drop box; the staged file with its note.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { size } from '../lib/format.js';

export function shortName(name) {
  // Counted and cut in characters: a cut never leaves half of one behind.
  const chars = Array.from(String(name || ''));
  if (chars.length <= 30) return chars.join('');
  const cut = t('console.attachment.chip.truncation');
  return chars.slice(0, 18).join('') + cut + chars.slice(-11).join('');
}

export function typeLabel(name, mime) {
  const ext = (/\.([a-z0-9]{1,5})$/i.exec(name || '') || [])[1];
  if (/pdf/i.test(mime || '') || /^pdf$/i.test(ext || '')) return t('console.attachment.type.pdf');
  if (/^txt$/i.test(ext || '')) return t('console.attachment.type.txt');
  return ext ? ext.toUpperCase() : t('console.attachment.type.file');
}

/**
 * @param {{name: string, mime?: string, size: number, inline?: boolean}} a
 * @param {{href?: string, thumb?: string, note?: string, mini?: boolean, onRemove?: () => void}} [o]
 */
export function chipView(a, o = {}) {
  const type = typeLabel(a.name, a.mime);
  const meta = o.note ? t('console.attachment.chip.meta-with-note', { type, size: size(a.size), note: o.note })
    : t('console.attachment.chip.meta', { type, size: size(a.size) });
  const name = shortName(a.name);
  return html`<div class="chipwrap ${o.mini ? 'mini' : ''}"><div class="chip">${o.thumb ? html`<img src=${o.thumb} alt="">` : html`<span class="glyph">${type}</span>`}
    <span class="fbody" dir="auto">${o.href ? html`<a class="fname" href=${o.href} target="_blank" rel="noopener noreferrer" dir="auto">${name}</a>` : html`<span class="fname" dir="auto">${name}</span>`}
      <span class="fmeta">${meta}</span></span></div>
    ${o.onRemove ? html`<button type="button" class="ghost danger chipx" aria-label=${t('console.attachment.remove-button.label')} @click=${o.onRemove}>${t('console.attachment.remove-button.glyph')}</button>` : nothing}</div>`;
}

/** The empty drop box; `pick(file)` receives a chosen or dropped file. */
export function dropBox(over, setOver, pick) {
  const drop = (e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer?.files?.[0]; if (f) pick(f); };
  return html`<label class="chip empty ${over ? 'over' : ''}" data-drop @dragover=${(e) => { e.preventDefault(); setOver(true); }}
    @dragleave=${() => setOver(false)} @drop=${drop}><span class="glyph">📎</span><span class="fbody"><span class="fname">${t('console.attachment.empty.title')}</span>
    <span class="fmeta">${t('console.attachment.empty.hint')}</span></span>
    <input type="file" hidden @change=${(e) => { const f = e.target.files?.[0]; if (f) pick(f); e.target.value = ''; }}></label>`;
}
