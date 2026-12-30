// Website settings: display name, read-only address, re-read and
// removal. Controls stay disabled until the site's record has been read.
import { html, nothing } from '../lib/lit.js';
import { t, tn } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { currentSite } from '../lib/store.js';
import { loadScreen, slot, noteView } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { autosave, seed, isSeeded, savedClass } from '../lib/autosave.js';
import { loadSites, patchSite } from '../lib/sites.js';
import { when } from '../lib/format.js';
import { go } from '../shell/routing.js';

const SCREEN = 'settings';

async function read(scope) {
  const r = await scope.call('/api/tenants');
  const site = (r?.tenants || []).find((x) => x.id === scope.site) || null;
  if (site) scope.paint((s) => { seed(s, SCREEN, 'name', site.name); patchSite(scope, site); });
  return site;
}

const saveName = autosave(SCREEN, 'name', async (scope, value) => {
  const r = await scope.api('/name', { method: 'POST', body: { name: value } });
  patchSite(scope, { name: r.name });
  return r.name;
});

async function reread() {
  const scope = forSite();
  const set = (label) => scope.paint((s) => { slot(s, SCREEN).reread = label; });
  set(t('console.reread.in-progress'));
  try {
    const r = await scope.api('/reindex', { method: 'POST' });
    set(tn('console.reread.done', r.pages_indexed));
    loadScreen(SCREEN, read, { quiet: true });
  } catch (err) { set(t('console.reread.error', { error: err.message })); }
  setTimeout(() => set(''), 2200);
}

async function remove(name) {
  if (!confirm(t('console.website-settings.remove.confirm', { name }))) return;
  const scope = forSite();
  try {
    await scope.api('', { method: 'DELETE' });
    await loadSites();
    go('site');
  } catch (err) { scope.paint((s) => { slot(s, SCREEN).notes.remove = { text: err.message, tone: 'bad' }; }); }
}

/** The name hint, with the Appearance screen's name as a link to it. */
function nameHint() {
  const text = t('console.website-settings.name.hint');
  const word = t('console.shell.sidebar.item.appearance');
  const at = text.lastIndexOf(word);
  if (at < 0) return text;
  return html`${text.slice(0, at)}<a href="#appearance" @click=${(e) => { e.preventDefault(); go('appearance'); }}>${word}</a>${text.slice(at + word.length)}`;
}

function view(s) {
  const site = currentSite(s);
  const st = slot(s, SCREEN);
  const ready = isSeeded(st, 'name');
  const name = site?.name || t('console.website-settings.remove.fallback-name');
  const lastRead = site?.indexed_at
    ? tn('console.website-settings.last-read', site.pages ?? 0, { when: when(site.indexed_at) })
    : t('console.website-settings.last-read.never');
  return html`<div id="settingscard">
    <p class="wssite">${icon('console-website-settings-site')}<span id="ws-site">${site?.name}</span></p>
    <section class="card"><div class="wshead"><div class="ltext"><h2>${t('console.website-settings.details.heading')}</h2>
      <p class="hint">${t('console.website-settings.details.hint')}</p></div>
      <span class="wsauto">${icon('console-website-settings-autosave')}${t('console.website-settings.details.autosave')}</span></div>
      <div class="wsgrid"><label class="field"><span>${t('console.website-settings.name.label')}</span>
        <input id="ws-name" maxlength="60" class=${savedClass(st, 'name')} .value=${st.saved?.name ?? ''} ?disabled=${!ready}
          @input=${saveName.input} @blur=${saveName.blur}><span class="hint">${nameHint()}</span></label>
      <label class="field"><span>${t('console.website-settings.url.label')}</span>
        <input id="ws-url" readonly tabindex="-1" .value=${site?.site_url || ''}>
        <span class="hint">${t('console.website-settings.url.hint.fragment-text')} <span class="lock">${t('console.website-settings.url.hint.fragment-lock')}</span></span></label></div>
      <p class="hint" id="ws-namemsg">${noteView(st.notes.name)}</p></section>
    <section class="card"><h2>${t('console.website-settings.content.heading')}</h2><p class="hint">${t('console.website-settings.content.hint')}</p>
      <div class="wsbox"><div class="b1"><span class="t"><b>${t('console.website-settings.content.label')}</b>${site?.indexed_at
        ? html`<span class="pill" id="ws-status">${t('console.website-settings.status.up-to-date')}</span>`
        : html`<span class="pill warn" id="ws-status">${t('console.website-settings.status.not-read')}</span>`}</span>
        <span class="when" id="ws-when">${lastRead}</span></div>
        <button type="button" class="ghost go" id="ws-reread" ?disabled=${!ready || !!st.reread} @click=${reread}>${st.reread || t('console.website-settings.content.reread-button')}</button></div>
      <p class="hint wsnote">${t('console.website-settings.content.note')}</p></section>
    <section class="card wsdanger"><h2>${t('console.website-settings.danger.heading')}</h2><p class="hint">${t('console.website-settings.danger.hint')}</p>
      <div class="line"></div><div class="wsrow"><div class="b1"><b>${t('console.website-settings.danger.remove.title')}</b>
        <p class="hint" id="ws-removewhy">${t('console.website-settings.remove.description', { name })}</p></div>
        <button type="button" class="ghost danger" id="ws-remove" ?disabled=${!ready} @click=${() => remove(name)}>${t('console.website-settings.danger.remove-button')}</button></div>
      ${st.notes.remove ? html`<p class="hint">${noteView(st.notes.remove)}</p>` : nothing}</section>
    <p class="hint wstip">${t('console.website-settings.pause-tip')}</p></div>`;
}

export default {
  detail: false,
  plain: false,
  load(s) { if (currentSite(s)) loadScreen(SCREEN, read); },
  desc(s) {
    const site = currentSite(s);
    return site ? t('console.website-settings.page-head.description.named', { name: site.name }) : t('console.website-settings.page-head.description');
  },
  view,
};
