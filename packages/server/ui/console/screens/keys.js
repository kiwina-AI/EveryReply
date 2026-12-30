// API keys: create a key (shown once) and revoke keys.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { loadScreen, slot, noteView } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { when } from '../lib/format.js';

const SCREEN = 'keys';
const read = (scope) => scope.call('/api/keys');

async function create() {
  const scope = forSite();
  const name = /** @type {HTMLInputElement} */ (document.getElementById('keyname')).value;
  const scopeValue = /** @type {HTMLSelectElement} */ (document.getElementById('keyscope')).value;
  scope.paint((s) => { Object.assign(slot(s, SCREEN), { busy: true, created: null }); slot(s, SCREEN).notes.key = null; });
  try {
    const r = await scope.call('/api/keys', { method: 'POST', body: { name, scope: scopeValue } });
    scope.paint((s) => { Object.assign(slot(s, SCREEN), { busy: false, created: r.key }); });
    const field = /** @type {HTMLInputElement} */ (document.getElementById('keyname'));
    if (field && scope.live()) field.value = '';
    loadScreen(SCREEN, read, { quiet: true });
  } catch (err) {
    scope.paint((s) => { slot(s, SCREEN).busy = false; slot(s, SCREEN).notes.key = { text: err.message || t('console.keys.create.error.default'), tone: 'bad' }; });
  }
}

async function revoke(k) {
  if (!confirm(t('console.keys.revoke.confirm', { name: k.name }))) return;
  const scope = forSite();
  try { await scope.call('/api/keys/' + encodeURIComponent(k.prefix), { method: 'DELETE' }); } catch (err) {
    scope.paint((s) => { slot(s, SCREEN).notes.key = { text: err.message, tone: 'bad' }; });
  }
  loadScreen(SCREEN, read, { quiet: true });
}

/** The hint with the last word of its first sentence in bold, as the reference shows it. */
function hint() {
  const text = t('console.api-keys.hint');
  const stop = text.indexOf('.');
  const head = text.slice(0, stop);
  const cut = head.lastIndexOf(' ') + 1;
  return html`${head.slice(0, cut)}<strong>${head.slice(cut)}</strong>${text.slice(stop)}`;
}

function shownOnce(key) {
  const [before, after] = t('console.keys.create.shown-once').split('{key}');
  return html`${before}<strong style="user-select:all;word-break:break-all">${key}</strong>${after}`;
}

function row(k) {
  return html`<tr><td data-l=${t('console.api-keys.table.name')}>${k.name}</td>
    <td data-l=${t('console.api-keys.table.access')}>${t(k.scope === 'read' ? 'console.keys.table.scope.read' : 'console.keys.table.scope.full')}</td>
    <td data-l=${t('console.api-keys.table.last-used')}>${k.last_used_at ? when(k.last_used_at) : t('console.keys.table.last-used.never')}</td>
    <td class="acts">${k.revoked_at ? html`<span class="pill idle">${t('console.keys.table.revoked')}</span>`
      : html`<button type="button" class="ghost danger" @click=${() => revoke(k)}>${t('console.keys.table.revoke')}</button>`}</td></tr>`;
}

export default {
  detail: false,
  load() { loadScreen(SCREEN, read); },
  view(s) {
    const st = slot(s, SCREEN);
    const keys = st.data?.keys || [];
    return html`<section class="card" id="account"><div id="acct-keys"><p class="hint keyhint">${hint()}</p>
      <div class="row keyrow"><input id="keyname" maxlength="80" placeholder=${t('console.api-keys.name.placeholder')} ?disabled=${!st.data || st.busy}>
        <select id="keyscope" ?disabled=${!st.data || st.busy}><option value="full">${t('console.api-keys.scope.full')}</option>
          <option value="read">${t('console.api-keys.scope.read')}</option></select>
        <button type="button" id="keyadd" ?disabled=${!st.data || st.busy} @click=${create}>${t('console.api-keys.create-button')}</button></div>
      <p class="hint" id="keymsg">${st.created ? shownOnce(st.created) : noteView(st.notes.key)}${st.error || nothing}</p>
      <table class="keytable"><thead><tr><th>${t('console.api-keys.table.name')}</th><th>${t('console.api-keys.table.access')}</th>
        <th>${t('console.api-keys.table.last-used')}</th><th></th></tr></thead><tbody id="keys">${keys.map(row)}</tbody></table></div></section>`;
  },
};
