// Knowledge base: upload, list, preview, download and delete of
// documents the assistant answers from.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { update, currentSite } from '../lib/store.js';
import { loadScreen, slot, noteView } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { previewDialog, openPreview, kb } from './knowledge-preview.js';

const read = (scope) => scope.api('/docs');
const reload = () => loadScreen('knowledge', read, { quiet: true });

async function upload() {
  const input = /** @type {HTMLInputElement} */ (document.getElementById('docfile'));
  const file = input.files?.[0];
  if (!file) return;
  const scope = forSite();
  const set = (patch) => scope.paint((s) => Object.assign(slot(s, 'knowledge'), patch));
  set({ busy: true });
  scope.paint((s) => { slot(s, 'knowledge').notes.doc = { text: t('console.knowledge.upload.reading', { file: file.name }), tone: '' }; });
  const body = new FormData();
  body.append('file', file);
  try {
    await scope.api('/docs', { method: 'POST', body });
    scope.paint((s) => { slot(s, 'knowledge').notes.doc = { text: t('console.knowledge.upload.added'), tone: 'ok' }; });
    input.value = '';
    set({ picked: false });
    reload();
  } catch (err) {
    scope.paint((s) => { slot(s, 'knowledge').notes.doc = { text: err.message, tone: 'bad' }; });
  }
  set({ busy: false });
}

async function remove(doc) {
  const scope = forSite();
  try { await scope.api('/docs/' + encodeURIComponent(doc.id), { method: 'DELETE' }); reload(); } catch (err) {
    scope.paint((s) => { slot(s, 'knowledge').notes.doc = { text: err.message, tone: 'bad' }; });
  }
}

const LINK = 'display:inline-block;padding:9px 15px;border-radius:8px;background:var(--soft);color:var(--ink);border:1px solid var(--line);text-decoration:none';

function row(site, doc) {
  const file = `/api/tenants/${encodeURIComponent(site)}/docs/${encodeURIComponent(doc.id)}/file?download=1`;
  return html`<tr><td data-l=${t('console.knowledge.table.column.file')}>${doc.name}</td>
    <td class="num" data-l=${t('console.knowledge.table.column.size')}>${t('console.knowledge.table.size', { kb: kb(doc.bytes) })}${
      doc.chunk_count ? nothing : html` <span class="warn">${t('console.knowledge.table.no-text')}</span>`}</td>
    <td class="acts" style="white-space:nowrap"><button type="button" class="ghost" data-prev=${doc.id} @click=${() => openPreview(doc)}>${t('console.knowledge.table.preview-button')}</button>
      <a href=${file} style=${LINK}>${t('console.knowledge.table.download-link')}</a>
      <button type="button" class="ghost danger" data-doc=${doc.id} @click=${() => remove(doc)}>${t('console.knowledge.table.delete-button')}</button></td></tr>`;
}

export default {
  detail: true,
  plain: false,
  load(s) { if (currentSite(s)) loadScreen('knowledge', read); },
  view(s) {
    const st = slot(s, 'knowledge');
    const docs = st.data?.docs || [];
    return html`<h2>${t('console.knowledge-base.heading')}</h2><p class="hint">${t('console.knowledge-base.hint')}</p>
      <div class="row"><input type="file" id="docfile" accept=".pdf,.txt,.md,.csv,text/plain,application/pdf" ?disabled=${st.busy}
          @change=${(e) => update((x) => { const k = slot(x, 'knowledge'); k.notes.doc = null; k.picked = !!e.target.files?.length; })}>
        <button type="button" id="docup" ?disabled=${st.busy || !st.data || !st.picked} @click=${upload}>${t('console.knowledge-base.upload-button')}</button>
        <span class="hint" id="docmsg">${st.error ? html`<span class="bad">${st.error}</span>` : noteView(st.notes.doc)}</span></div>
      <table style="margin-top:12px"><thead><tr><th>${t('console.knowledge-base.table.file')}</th><th>${t('console.knowledge-base.table.size')}</th><th></th></tr></thead>
        <tbody id="docs">${st.data && !docs.length ? html`<tr><td class="empty" colspan="3">${t('console.knowledge.table.empty')}</td></tr>` : docs.map((d) => row(s.current, d))}</tbody></table>`;
  },
  dialogs(s) { return previewDialog(s); },
};
