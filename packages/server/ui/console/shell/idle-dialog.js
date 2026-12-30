// The idle sign-out warning.
import { html } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { stay, signOutNow } from '../lib/idle.js';
import { focusQuietly } from '../lib/focus.js';
import { modal } from './dialog.js';

export function idleDialog(s) {
  return html`<dialog id="idledlg" class="plain" role="alertdialog" aria-labelledby="idlehead" aria-describedby="idlebody"
    style="max-width:26rem" ${modal(s.idleWarning, (el) => focusQuietly(el.querySelector('#idlestay')))}
    @cancel=${(e) => { e.preventDefault(); stay(); }}>
    <h2 id="idlehead" style="margin:0 0 6px">${t('console.idle-dialog.heading')}</h2>
    <p id="idlebody" class="hint" style="margin:0">${t('console.idle-dialog.body')}</p>
    <div class="row" style="margin-top:16px;gap:8px"><button type="button" id="idlestay" @click=${stay}>${t('console.idle-dialog.stay-button')}</button>
      <button type="button" id="idleout" class="ghost" @click=${signOutNow}>${t('console.idle-dialog.sign-out-button')}</button></div>
  </dialog>`;
}
