// Knowledge base document preview: the original file
// in a frame, or the text the assistant reads from it.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { update } from '../lib/store.js';
import { slot } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { modal } from '../shell/dialog.js';

/** Whole kilobytes, at least 1. */
export const kb = (bytes) => Math.max(1, Math.ceil((bytes || 0) / 1024));

const set = (patch) => update((s) => { const p = slot(s, 'knowledge').prev; if (p) Object.assign(p, patch); });
const close = () => update((s) => { slot(s, 'knowledge').prev = null; });

export function openPreview(doc) {
  update((s) => { slot(s, 'knowledge').prev = { doc, tab: 'doc', text: null }; });
}

async function showText() {
  set({ tab: 'text' });
  const scope = forSite();
  let doc = null;
  scope.paint((s) => { doc = slot(s, 'knowledge').prev?.doc; });
  if (!doc) return;
  try {
    const r = await scope.api('/docs/' + encodeURIComponent(doc.id) + '/text');
    scope.paint(() => set({ text: r.text ?? '' }));
  } catch (err) { scope.paint(() => set({ text: '', error: err.message })); }
}

export function previewDialog(s) {
  const p = slot(s, 'knowledge').prev;
  const doc = p?.doc;
  const src = doc ? `/api/tenants/${encodeURIComponent(s.current)}/docs/${encodeURIComponent(doc.id)}/file` : '';
  const hint = !p ? '' : p.tab === 'text' ? t('console.knowledge.preview.hint.text')
    : doc.has_original ? t('console.knowledge.preview.hint.original', { kb: kb(doc.bytes) }) : t('console.knowledge.preview.no-original');
  return html`<dialog id="prevdlg" ${modal(!!p)} @close=${close} @click=${(e) => { if (e.target.id === 'prevdlg') close(); }}>${p ? html`
    <div class="previn"><div class="row"><h2 id="prevtitle" dir="auto">${doc.name}</h2>
        <button type="button" class="ghost" id="tabdoc" @click=${() => set({ tab: 'doc' })}>${t('console.knowledge-base.preview-dialog.document-tab')}</button>
        <button type="button" class="ghost" id="tabtext" @click=${showText}>${t('console.knowledge-base.preview-dialog.text-tab')}</button>
        <button type="button" class="ghost" id="prevclose" @click=${close}>${t('console.knowledge-base.preview-dialog.close-button')}</button></div>
      <p class="hint" id="prevhint">${p.error ? html`<span class="bad">${p.error}</span>` : hint}</p>
      ${p.tab === 'doc' && doc.has_original ? html`<iframe id="prevframe" title=${doc.name} src=${src} sandbox=""></iframe>` : nothing}
      <pre id="prevbody" ?hidden=${p.tab !== 'text'}>${p.text ?? t('console.knowledge.preview.loading')}</pre></div>` : nothing}</dialog>`;
}
