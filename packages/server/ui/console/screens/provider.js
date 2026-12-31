// AI provider: restart notice, status of both providers (from
// state.llm, the same record as the top bar's model chip), the settings form,
// the rates and the save footer.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { api } from '../lib/net.js';
import { state, update } from '../lib/store.js';
import { loadScreen, slot, noteView } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { autosave, seed, isSeeded } from '../lib/autosave.js';
import { SCREEN, draftFrom, isDirty, fields, validate, serverErrors, summary } from './provider-form.js';
import { restartServer } from '../lib/restart.js';
import { refreshLlm } from '../lib/llm.js';
import { statusCards, ratesCard } from './provider-cards.js';

async function read(scope) {
  // The published price list can take a while to arrive: the screen never waits for it.
  const lookup = scope.call('/api/system/pricing/lookup');
  lookup.then((rates) => scope.paint((s) => { slot(s, SCREEN).rates = rates; }), () => undefined);
  const [cfg, sys] = await Promise.all([scope.call('/api/llm/config'), scope.call('/api/system')]);
  scope.paint((s) => {
    const st = slot(s, SCREEN);
    if (!isDirty(st)) { st.fd = draftFrom(cfg); st.fds = draftFrom(cfg); }
    st.cfg = cfg;
    const p = sys.pricing || {};
    seed(s, SCREEN, 'price', JSON.stringify({ in: p.in ?? '', out: p.out ?? '', currency: p.currency || 'USD' }));
  });
  return { pricing: sys.pricing || {} };
}


async function save() {
  const scope = forSite();
  const draft = state.screens[SCREEN].fd;
  const errors = validate(draft);
  if (Object.keys(errors).length) { scope.paint((s) => { slot(s, SCREEN).errors = errors; }); return; }
  scope.paint((s) => { Object.assign(slot(s, SCREEN), { saving: true, errors: {} }); });
  const side = (d) => ({ provider: d.provider, model: d.model.trim(), base_url: d.base_url.trim(), cf_account_id: d.cf_account_id.trim(),
    api_key: d.api_key.trim(), keep_key: d.keep_key });
  try {
    const cfg = await scope.call('/api/llm/config', { method: 'POST', body: { primary: side(draft.primary), backup: { ...side(draft.backup), enabled: draft.backup.enabled } } });
    scope.paint((s) => { Object.assign(slot(s, SCREEN), { cfg, fd: draftFrom(cfg), fds: draftFrom(cfg), saving: false }); });
    refreshLlm();
    loadScreen(SCREEN, read, { quiet: true });
    // The restart notice is drawn at the top of the screen; bring it into view.
    if (cfg?.pending) requestAnimationFrame(() => document.getElementById('lp-restart')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  } catch (err) {
    scope.paint((s) => { const st = slot(s, SCREEN); st.saving = false; st.errors = serverErrors(err.body); st.notes.save = { text: err.message, tone: 'bad' }; });
  }
}

function discard() {
  forSite().paint((s) => { const st = slot(s, SCREEN); st.fd = JSON.parse(JSON.stringify(st.fds)); st.errors = {}; st.notes.save = null; });
}

async function restart() {
  const scope = forSite();
  const done = (note = null) => scope.paint((s) => { const st = slot(s, SCREEN); st.restarting = false; if (note) st.notes.save = note; });
  scope.paint((s) => { slot(s, SCREEN).restarting = true; });
  await restartServer({
    onRefused: (message) => done({ text: message, tone: 'bad' }),
    onTimeout: () => done(),
    onBack: () => { done(); refreshLlm(); loadScreen(SCREEN, read, { quiet: true }); },
  });
}

function priceValue() {
  const v = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id))?.value ?? '';
  return JSON.stringify({ in: v('price-in').trim(), out: v('price-out').trim(), currency: v('price-cur') });
}
const savePrice = autosave(SCREEN, 'price', async (scope, value) => {
  const v = JSON.parse(value);
  scope.paint((s) => { const st = slot(s, SCREEN); st.notes.price = { text: t('console.provider.pricing.saving'), tone: '' }; st.notes.priceok = null; });
  try {
    await scope.call('/api/system/pricing', { method: 'POST', body: v });
    // The field's own note is cleared by the save that ends; the outcome is kept beside it.
    scope.paint((s) => { slot(s, SCREEN).notes.priceok = { text: t('console.provider.pricing.saved'), tone: 'ok' }; });
  } catch (err) { scope.paint((s) => { slot(s, SCREEN).notes.price = null; }); throw err; }
  return value;
});
const priceEvent = () => ({ target: { value: priceValue() } });

function restartBanner(st) {
  const cfg = st.cfg;
  if (!cfg?.pending) return nothing;
  return html`<div id="lp-restart" class="lprestart" role="status" aria-live="polite"><span class="lprsym">${icon('console-restart-required')}</span>
    <div class="lprcopy"><strong>${t('console.ai-provider.restart.heading')}</strong><div>${t('console.ai-provider.restart.body')}</div></div>
    ${cfg.restartable ? html`<button type="button" id="lp-restartbtn" ?disabled=${st.restarting} @click=${restart}>${icon('console-restart-button')}${t('console.ai-provider.restart.button')}</button>` : nothing}</div>`;
}

function footer(st) {
  const dirty = isDirty(st);
  const pending = !dirty && st.cfg?.pending;
  const [ico, key, color] = dirty ? ['console-provider-unsaved', 'dirty', '#bc7a13'] : pending ? ['console-provider-pending', 'pending', '#9c6408']
    : ['console-provider-check', 'clean', '#328226'];
  return html`<div id="lp-footer"><div class="lpsaveleft"><span id="lp-dirtyicon" style="color:${color}">${icon(ico, dirty ? { size: 10 } : {})}</span>
    <span id="lp-dirtylabel">${t('console.provider.form.footer.' + key)}</span></div>
    <div class="lpsaveacts"><button type="button" id="lp-discard" ?disabled=${!dirty || st.saving} @click=${discard}>${t('console.ai-provider.footer.discard-button')}</button>
      <button type="button" id="lp-save" ?disabled=${!dirty || st.saving} @click=${save}>${t('console.ai-provider.footer.save-button')}</button></div></div>`;
}

function form(st) {
  if (!st.fd || !st.cfg?.writable) return nothing;
  const on = st.fd.backup.enabled;
  return html`<form id="lp-form" @submit=${(e) => { e.preventDefault(); save(); }}>
    <section class="card lpsec"><div class="lpsechead"><div><h2>${t('console.ai-provider.form.primary.heading')}</h2><p class="hint">${t('console.ai-provider.form.primary.hint')}</p></div>
      ${Object.keys(validate(st.fd)).some((k) => k.startsWith('primary.')) ? html`<span class="lptag" aria-label=${t('console.ai-provider.form.primary.required-tag.aria-label')}>${t('console.ai-provider.form.primary.required-tag')}</span>` : nothing}</div>
      <div id="lp-primary-fields">${fields(st, 'primary')}</div></section>
    <section class="card lpsec"><div class="lpsechead"><div><h2>${t('console.ai-provider.form.backup.heading')}</h2><p class="hint">${t('console.ai-provider.form.backup.hint')}</p></div>
      <div class="lpopt"><label for="lp-btoggle">${t('console.ai-provider.form.backup.toggle.label')}</label>
        <span id="lp-btogglelbl">${t(on ? 'console.provider.form.backup-toggle.on' : 'console.provider.form.backup-toggle.off')}</span>
        <button type="button" id="lp-btoggle" class="lpswitch ${on ? 'on' : ''}" role="switch" aria-checked=${on ? 'true' : 'false'}
          aria-label=${t('console.ai-provider.form.backup.toggle.aria-label')} ?disabled=${!st.cfg}
          @click=${() => forSite().paint((s) => { slot(s, SCREEN).fd.backup.enabled = !on; })}></button></div></div>
      ${on ? html`<div id="lp-backup-fields">${fields(st, 'backup')}</div>`
        : html`<div class="lpoff" id="lp-boff"><strong>${t('console.ai-provider.form.backup.off.heading')}</strong><span>${t('console.ai-provider.form.backup.off.body')}</span></div>`}</section>
  </form>`;
}

let guarded = false;

export default {
  detail: false,
  load() {
    if (!guarded) {
      guarded = true;
      addEventListener('beforeunload', (e) => { if (isDirty(state.screens[SCREEN] || {})) { e.preventDefault(); e.returnValue = ''; } });
    }
    loadScreen(SCREEN, read);
    refreshLlm();
  },
  view(s) {
    const st = slot(s, SCREEN);
    const errs = st.errors && Object.keys(st.errors).length ? summary(st.errors) : '';
    const p = st.data?.pricing;
    return html`<div id="providercard">${restartBanner(st)}${statusCards(s)}${form(st)}
      ${ratesCard(st, p, isSeeded(st, 'price'), priceEvent, savePrice)}
      ${errs || st.notes.save ? html`<div id="lp-errors" class="lperrors" role="alert">${errs || noteView(st.notes.save)}</div>` : nothing}
      ${st.error ? html`<p class="hint bad">${st.error}</p>` : nothing}
      ${st.cfg?.writable ? footer(st) : nothing}</div>`;
  },
};
