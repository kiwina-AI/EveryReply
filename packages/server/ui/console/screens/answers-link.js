// The editor's link dialog. The selection inside the
// answer is kept while the dialog is open and the link is applied to it.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { update } from '../lib/store.js';
import { slot } from '../lib/screen.js';
import { modal } from '../shell/dialog.js';
import { focusQuietly } from '../lib/focus.js';
import { toMarkdown } from './answers-md.js';
import { safeHttpUrl } from '../lib/answer.js';

let range = null;
let anchor = null;
const set = (fn) => update((s) => fn(slot(s, 'answers')));

/** Opens the dialog for the current selection in the answer. */
export function openLink() {
  const el = document.getElementById('ca-content');
  const sel = getSelection();
  range = sel && sel.rangeCount && el?.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
  const node = range?.commonAncestorContainer;
  anchor = (node instanceof Element ? node : node?.parentElement)?.closest?.('a') || null;
  if (anchor && !el.contains(anchor)) anchor = null;
  const text = anchor ? anchor.textContent : range ? range.toString() : '';
  set((x) => { x.link = { open: true, edit: !!anchor, text, url: anchor?.getAttribute('href') || '', msg: '' }; });
}

function close() { set((x) => { if (x.link) x.link.open = false; }); focusQuietly(document.getElementById('ca-content')); }

function commit(remove = false) {
  const text = /** @type {HTMLInputElement} */ (document.getElementById('lnktext')).value;
  // Only a web address is a link: an answer is never given one that runs or leaves the web.
  const url = safeHttpUrl(/** @type {HTMLInputElement} */ (document.getElementById('lnkurl')).value.trim()) ?? '';
  if (!remove && !url) { set((x) => { x.link.msg = t('console.answers.link-dialog.error.no-address'); }); return; }
  const el = document.getElementById('ca-content');
  if (!el) return close();
  if (anchor && remove) anchor.replaceWith(document.createTextNode(anchor.textContent));
  else if (anchor) { anchor.setAttribute('href', url); anchor.textContent = text || url; }
  else {
    const a = document.createElement('a');
    a.href = url; a.textContent = text || url;
    if (range) { range.deleteContents(); range.insertNode(a); } else el.appendChild(a);
  }
  const md = toMarkdown(el);
  set((x) => { x.link.open = false; if (x.editing) x.editing.md = md; });
}

export function linkDialog(st) {
  const l = st.link || {};
  const focus = (d) => focusQuietly(d.querySelector(l.edit ? '#lnkurl' : '#lnktext'));
  return html`<dialog id="lnkdlg" class="plain" style="max-width:28rem;width:94vw" ${modal(!!l.open, focus)} @close=${() => set((x) => { if (x.link) x.link.open = false; })}>
    <h2 id="lnkhead" style="margin:0 0 14px">${t(l.edit ? 'console.answers.link-dialog.title.edit' : 'console.answers.link-dialog.title.add')}</h2>
    <label class="flabel" for="lnktext">${t('console.curated-answers.link-dialog.text.label')}</label>
    <input id="lnktext" dir="auto" style="width:100%" .value=${l.text || ''}>
    <label class="flabel" for="lnkurl" style="margin-top:12px">${t('console.curated-answers.link-dialog.address.label')}</label>
    <input id="lnkurl" type="url" style="width:100%" placeholder=${t('console.curated-answers.link-dialog.address.placeholder')} .value=${l.url || ''}>
    <p class="hint" id="lnkmsg">${l.msg ? html`<span class="bad">${l.msg}</span>` : nothing}</p>
    <div class="row" style="margin-top:14px;gap:8px"><button type="button" id="lnkok" @click=${() => commit()}>${t('console.curated-answers.link-dialog.save-button')}</button>
      <button type="button" class="ghost" id="lnkcancel" @click=${close}>${t('console.curated-answers.link-dialog.cancel-button')}</button>
      <button type="button" class="ghost" id="lnkremove" style="margin-inline-start:auto;color:var(--bad)" ?hidden=${!l.edit} @click=${() => commit(true)}>${t('console.curated-answers.link-dialog.remove-button')}</button></div>
  </dialog>`;
}
