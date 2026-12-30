// The "Create curated answer" dialog opened from Chats.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { update } from '../lib/store.js';
import { slot } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { modal } from '../shell/dialog.js';
import { focusQuietly } from '../lib/focus.js';
import { reload } from './chats.js';

const close = () => update((s) => { slot(s, 'chats').curate = null; });

async function save() {
  const question = /** @type {HTMLInputElement} */ (document.getElementById('caq')).value.trim();
  const answer = /** @type {HTMLTextAreaElement} */ (document.getElementById('caa')).value.trim();
  const scope = forSite();
  const set = (patch) => scope.paint((s) => { const c = slot(s, 'chats').curate; if (c) Object.assign(c, patch); });
  if (!question || !answer) { set({ msg: { text: t('console.chats.curate-dialog.error.both-needed'), tone: 'bad' } }); return; }
  set({ busy: true, msg: null });
  try {
    await scope.api('/overrides', { method: 'POST', body: { question, answer } });
    scope.paint((s) => { slot(s, 'chats').curate = null; });
    reload();
  } catch (err) { set({ busy: false, msg: { text: err.message, tone: 'bad' } }); }
}

export function curateDialog(s) {
  const c = slot(s, 'chats').curate;
  return html`<dialog id="cadlg" class="plain" style="max-width:30rem;width:94vw" ${modal(!!c?.open, (el) => queueMicrotask(() => focusQuietly(el.querySelector('#caa'))))}
    @close=${close}>${c ? html`
    <h2 id="cahead" style="margin:0 0 6px">${t('console.chats.create-answer-dialog.heading')}</h2>
    <p class="hint" style="margin:0 0 14px">${t('console.chats.create-answer-dialog.hint')}</p>
    <label class="flabel" for="caq">${t('console.chats.create-answer-dialog.question.label')}</label>
    <input id="caq" dir="auto" maxlength="300" .value=${c.q || ''}>
    <label class="flabel" for="caa" style="margin-top:12px">${t('console.chats.create-answer-dialog.answer.label')}</label>
    <textarea id="caa" dir="auto" rows="4" maxlength="2000"></textarea>
    <p class="hint" id="camsg">${c.msg ? html`<span class=${c.msg.tone}>${c.msg.text}</span>` : nothing}</p>
    <div class="row"><button type="button" id="casave" ?disabled=${!!c.busy} @click=${save}>${t('console.chats.create-answer-dialog.save-button')}</button>
      <button type="button" class="ghost" id="cacancel" @click=${close}>${t('console.chats.create-answer-dialog.cancel-button')}</button></div>` : nothing}
  </dialog>`;
}
