// The first-run form: what happens next, and the add form.
import { html, nothing, unsafeHTML } from '../lib/lit.js';
import { t, tn } from '../lib/t.js';
import { iconMarkup } from '../lib/icons.js';
import { api } from '../lib/net.js';
import { update } from '../lib/store.js';
import { slot } from '../lib/screen.js';
import { loadSites } from '../lib/sites.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };

async function add() {
  const url = /** @type {HTMLInputElement} */ (document.getElementById('site')).value.trim();
  const name = /** @type {HTMLInputElement} */ (document.getElementById('sname')).value.trim();
  const set = (patch) => update((s) => Object.assign(slot(s, 'add'), patch));
  set({ busy: true, result: null });
  try {
    const r = await api('/api/tenants', { method: 'POST', body: { site_url: url, name } });
    const seconds = Math.round((r.elapsed_ms || 0) / 100) / 10;
    set({ busy: false, result: { tone: 'ok', text: tn('console.overview.add-site.result', r.pages_indexed, { seconds }), warning: r.warning } });
    await loadSites();
  } catch (err) {
    set({ busy: false, result: { tone: 'bad', text: err.message } });
  }
}

const enter = (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };

function art() {
  const label = t('console.overview.add-site.illustration.bubble').replace(/[&<>]/g, (c) => ESC[c]);
  return unsafeHTML(iconMarkup('console-overview-hero-art').replace(/(<text[^>]*>)[^<]*/, (_, open) => open + label));
}

export function addSiteView(s) {
  const st = slot(s, 'add');
  const step = (n) => html`<div><span class="n">${n}</span><div><b>${t(`console.overview.next-steps.step-${n}.title`)}</b>
    <p class="hint">${t(`console.overview.next-steps.step-${n}.hint`)}</p></div></div>`;
  return html`<section class="card" id="nextsteps"><h2>${t('console.overview.next-steps.heading')}</h2><div class="steps">${[1, 2, 3].map(step)}</div></section>
  <section class="card hero" id="addcard"><div class="heroform"><span class="herotag">${t('console.overview.add-site.tag')}</span>
    <h2 id="addhead">${t('console.overview.add-site.heading')}</h2><p class="hint">${t('console.overview.add-site.intro')}</p>
    <div class="herofields"><label class="field"><span>${t('console.overview.add-site.url.label')}</span>
        <input id="site" type="url" placeholder=${t('console.overview.add-site.url.placeholder')} ?disabled=${st.busy} @keydown=${enter} autofocus></label>
      <label class="field"><span>${t('console.overview.add-site.name.label-text')} <small class="hint">${t('console.overview.add-site.name.optional')}</small></span>
        <input id="sname" placeholder=${t('console.overview.add-site.name.placeholder')} maxlength="60" ?disabled=${st.busy} @keydown=${enter}></label></div>
    <div class="row" style="margin-top:14px"><button type="button" id="add" ?disabled=${st.busy} @click=${add}>${t('console.overview.add-site.submit-button')}</button></div>
    <p class="hint" id="addhelp" style="margin:10px 0 0" ?hidden=${st.busy || st.result?.tone === 'ok'}>${t('console.overview.add-site.help')}</p>
    <p class="hint" id="addmsg" style="margin:10px 0 0">${st.busy ? t('console.overview.add-site.reading')
      : st.result ? html`<span class=${st.result.tone}>${st.result.text}</span>${st.result.warning ? html` <span class="warn">${st.result.warning}</span>` : nothing}` : nothing}</p>
  </div><div class="heroart" aria-hidden="true">${art()}</div></section>`;
}
