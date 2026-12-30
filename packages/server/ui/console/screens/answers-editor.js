// The answer editor panel: question, rich answer in
// pell with its toolbar, attachment, chat chip, live preview, and
// save, cancel and delete. The open answer lives in the screen's state.
import { html, nothing, unsafeHTML, ref } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { update } from '../lib/store.js';
import { slot } from '../lib/screen.js';
import { renderAnswerHtml } from '../lib/answer.js';
import { loadPell } from '../lib/vendor.js';
import { toMarkdown } from './answers-md.js';
import { chipView, dropBox } from './answers-chip.js';
import { openLink } from './answers-link.js';

const set = (fn) => update((s) => fn(slot(s, 'answers')));
const ACTIONS = [['bold', 'bold'], ['italic', 'italic'], ['underline', 'underline'], ['link', 'link'], ['ulist', 'ulist'], ['olist', 'olist']];
const TITLE = { link: 'console.answers.editor.toolbar.link.title' };

/** Editor HTML for stored Markdown: the core renderer, with its line breaks as <br>. */
function seedHtml(md) {
  return renderAnswerHtml(md).replace(/\n(?=<\/?(?:ul|ol|li)\b)|(<\/?(?:ul|ol|li)>)\n/g, '$1').replace(/\n/g, '<br>');
}

/** pell built once per opened answer inside #ca-pell; lit never renders its children. */
function pellEditor(ed) {
  return ref((el) => {
    if (!(el instanceof HTMLElement) || el.dataset.seed === String(ed.key)) return;
    el.dataset.seed = String(ed.key);
    const md = ed.md;
    loadPell().then((pell) => {
      if (el.dataset.seed !== String(ed.key)) return;
      el.replaceChildren();
      const actions = ACTIONS.map(([name, key]) => ({ name, icon: t(`console.editor.toolbar.${key}.icon`),
        title: t(TITLE[name] || `console.editor.toolbar.${key}.title`), ...(name === 'link' ? { result: openLink } : {}) }));
      const editor = pell.init({ element: el, actions, defaultParagraphSeparator: 'div', styleWithCSS: false,
        classes: { actionbar: 'ca-tools', button: 'ca-tool', content: 'ca-content', selected: 'pell-button-selected' },
        onChange: (h) => { const out = toMarkdown(h); set((x) => { if (x.editing) x.editing.md = out; }); } });
      el.querySelectorAll('.ca-tool').forEach((b, i) => { b.dataset.cmd = ACTIONS[i][1]; });
      editor.content.id = 'ca-content';
      editor.content.dir = 'auto';
      editor.content.innerHTML = md ? seedHtml(md) : '';
    });
  });
}

function attachment(ed, row, tenantFile) {
  const setOver = (v) => set((x) => { if (x.editing) x.editing.over = v; });
  const pick = (f) => set((x) => { if (x.editing) Object.assign(x.editing, { staged: f, remove: false }); });
  if (ed.staged) {
    return chipView({ name: ed.staged.name, mime: ed.staged.type, size: ed.staged.size }, { note: t('console.answers.editor.attachment.not-saved'),
      onRemove: () => set((x) => { x.editing.staged = null; }) });
  }
  if (row?.attachment && !ed.remove) {
    const a = row.attachment;
    return chipView(a, { href: tenantFile, thumb: a.inline && /^image\//.test(a.mime) ? tenantFile : '', onRemove: () => set((x) => { x.editing.remove = true; }) });
  }
  return html`${dropBox(!!ed.over, setOver, pick)}${ed.remove ? html`<span class="hint">${t('console.answers.editor.attachment.removed-on-save')}</span>` : nothing}`;
}

function preview(ed, row, file) {
  const q = ed.q.trim();
  const a = row?.attachment && !ed.remove ? row.attachment : ed.staged ? { name: ed.staged.name, mime: ed.staged.type, size: ed.staged.size } : null;
  return html`<div class="ca-chat"><div class="ca-bub me" id="ca-pq" dir="auto">${q || t('console.curated-answers.editor.preview.question-default')}</div>
    <div class="ca-bub them" id="ca-pa" dir="auto">${ed.md.trim() ? unsafeHTML(renderAnswerHtml(ed.md)) : t('console.curated-answers.editor.preview.answer-default')}</div>
    <div id="ca-pfile">${a ? html`<div class="ca-bub them file">${chipView(a, { href: file })}</div>` : nothing}</div></div>`;
}

/**
 * @param {any} s @param {any} st the screen slot
 * @param {{save: () => void, close: () => void, remove: (o: any) => void, file: (o: any) => string}} act
 */
export function panelView(s, st, act) {
  const ed = st.editing;
  if (!ed) return html`<aside class="ca-panel" id="ca-panel" hidden></aside>`;
  const row = ed.id ? (st.data?.overrides || []).find((o) => o.id === ed.id) : null;
  const used = (st.data?.overrides || []).filter((o) => o.in_menu && o.id !== ed.id).length;
  const full = !ed.inMenu && used >= s.menuSize;
  const file = row ? act.file(row) : '';
  return html`<aside class="ca-panel" id="ca-panel" aria-label=${t('console.curated-answers.editor.aria-label')}
      @keydown=${(e) => { if (e.key === 'Escape' && !document.querySelector('#lnkdlg[open]')) { e.stopPropagation(); act.close(); } }}>
    <div class="ca-panel-head"><div><h3 id="ca-title">${t(ed.id ? 'console.answers.editor.title.existing' : 'console.answers.editor.title.new')}</h3>
      <p class="hint">${t('console.curated-answers.editor.hint')}</p></div>
      <button type="button" class="ghost ca-x" id="ca-close" aria-label=${t('console.curated-answers.editor.close.aria-label')} @click=${act.close}>${icon('console-answers-editor-close')}</button></div>
    <label class="ca-field"><span>${t('console.curated-answers.editor.question.label')}</span>
      <input id="oq" dir="auto" maxlength="300" placeholder=${t('console.curated-answers.editor.question.placeholder')} .value=${ed.q}
        @input=${(e) => set((x) => { x.editing.q = e.target.value; })}></label>
    <div class="ca-field"><span>${t('console.curated-answers.editor.answer.label')}</span><div class="ca-editor"><div id="ca-pell" ${pellEditor(ed)}></div></div></div>
    <div class="ca-att"><div class="ca-att-head"><span>${t('console.curated-answers.editor.attachment.heading')}</span><span class="hint">${t('console.curated-answers.editor.attachment.hint')}</span></div>
      <div id="ca-attbody">${attachment(ed, row, file)}</div></div>
    <label class="ca-field ca-chipfield"><span><input type="checkbox" id="ca-inmenu" .checked=${ed.inMenu} ?disabled=${full}
      @change=${(e) => set((x) => { x.editing.inMenu = e.target.checked; })}>${t('console.curated-answers.editor.chip.checkbox')}</span>
      <span class="hint" id="ca-chiphint">${full ? t('console.answers.editor.chip.full-hint', { count: s.menuSize }) : nothing}</span></label>
    <div class="ca-field"><span>${t('console.curated-answers.editor.preview.label')}</span>${preview(ed, row, file)}</div>
    <div class="ca-save"><button type="button" id="addo" ?disabled=${ed.busy} @click=${act.save}>${t('console.curated-answers.editor.save-button')}</button>
      <button type="button" class="ghost" id="ca-cancel" @click=${act.close}>${t('console.curated-answers.editor.cancel-button')}</button>
      ${ed.id ? html`<button type="button" class="ghost danger" id="ca-del" ?disabled=${ed.busy} @click=${() => act.remove(row)}>${t('console.curated-answers.editor.delete-button')}</button>` : nothing}</div>
    <p class="hint" id="ca-msg">${ed.msg ? (ed.msg.tone ? html`<span class=${ed.msg.tone}>${ed.msg.text}</span>` : ed.msg.text) : nothing}</p>
  </aside>`;
}
