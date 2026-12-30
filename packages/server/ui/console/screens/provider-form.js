// AI provider settings form: the draft for the primary and the
// backup provider, its fields per provider, and client-side validation. The
// draft is state; every field is held disabled until the stored values land.
import { html, nothing } from '../lib/lit.js';
import { t, tn } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { forSite } from '../lib/site.js';
import { slot } from '../lib/screen.js';
import { validateDraft } from './provider-rules.js';

export const SCREEN = 'provider';
const PROVIDERS = [['openai', 'console.provider.name.openai'], ['anthropic', 'console.provider.name.anthropic'],
  ['deepseek', 'console.provider.name.deepseek'], ['cloudflare', 'console.provider.form.provider.option.cloudflare'], ['compat', 'console.provider.form.provider.option.compat']];
const SERVER_FIELD = { provider: 'provider', model: 'model', baseUrl: 'base_url', apiKey: 'api_key', cfAccountId: 'cf_account_id' };

export { draftFrom } from './provider-rules.js';

export const isDirty = (st) => !!st.fd && JSON.stringify(st.fd) !== JSON.stringify(st.fds);

/** Changes one draft value, through the site scope captured now. */
export function setDraft(side, field, value) {
  forSite().paint((s) => { const st = slot(s, SCREEN); st.fd[side][field] = value; if (st.errors) delete st.errors[side + '.' + field]; });
}

/** Client-side checks; returns {side.field: message}. */
export const validate = (draft) => validateDraft(draft, PROVIDERS.map(([id]) => id), t);

/** Errors from a refused save (400 with errors[]). */
export function serverErrors(body) {
  const out = {};
  for (const e of body?.errors || []) out[e.side + '.' + (SERVER_FIELD[e.field] || e.field)] = e.message;
  return out;
}

export function summary(errors) {
  const list = Object.values(errors);
  return list.length ? tn('console.provider.form.error.summary', list.length, { first: list[0] }) : '';
}

function field(st, side, name, label, control, { help = '', full = false, required = true } = {}) {
  const err = st.errors?.[side + '.' + name];
  return html`<div class="lpfield ${full ? 'full' : ''} ${err ? 'invalid' : ''}" id=${`wrap-${side}-${name}`}>
    <label for=${`lp-${side}-${name}`}>${label}${required ? html` <span class="lpreq">${t('console.provider.form.required-mark')}</span>` : nothing}</label>
    ${control}${help ? html`<div class="lphelp">${help}</div>` : nothing}<div class="lperr" ?hidden=${!err}>${err || nothing}</div></div>`;
}

function removeKey(side) {
  if (!confirm(t('console.provider.form.key.remove.confirm'))) return;
  setDraft(side, 'keep_key', false);
}

/** The field grid for one side of the form. */
export function fields(st, side) {
  const d = st.fd[side];
  const off = !st.cfg;
  const id = (n) => `lp-${side}-${n}`;
  const text = (n, placeholder) => html`<input id=${id(n)} .value=${d[n]} placeholder=${placeholder} ?disabled=${off} autocomplete="off" spellcheck="false"
    @input=${(e) => setDraft(side, n, e.target.value)}>`;
  const compat = d.provider === 'compat';
  const stored = d.key_set && d.keep_key;
  const modelPh = t(compat ? 'console.provider.form.model.placeholder.compat' : d.provider === 'cloudflare'
    ? 'console.provider.form.model.placeholder.cloudflare' : 'console.provider.form.model.placeholder');
  const shown = !!st.show?.[side];
  const key = html`<div class="lpkey"><input id=${id('api_key')} type=${shown ? 'text' : 'password'} .value=${d.api_key} ?disabled=${off} autocomplete="new-password"
      placeholder=${t(stored ? 'console.provider.form.key.placeholder.saved' : 'console.provider.form.key.placeholder')} @input=${(e) => setDraft(side, 'api_key', e.target.value)}>
    <button type="button" data-show ?disabled=${off} @click=${() => forSite().paint((s) => { const x = slot(s, SCREEN); x.show = { ...x.show, [side]: !shown }; })}>${t(shown ? 'console.provider.form.key.hide' : 'console.provider.form.key.show')}</button></div>`;
  return html`<div class="lpgrid">
    ${field(st, side, 'provider', t('console.provider.form.provider.label'), html`<select id=${id('provider')} ?disabled=${off}
      @change=${(e) => setDraft(side, 'provider', e.target.value)}>${PROVIDERS.map(([v, k]) => html`<option value=${v} ?selected=${d.provider === v}>${t(k)}</option>`)}</select>`)}
    ${field(st, side, 'model', t('console.provider.form.model.label'), text('model', modelPh), { help: t('console.provider.form.model.help') })}
    ${compat ? field(st, side, 'base_url', t('console.provider.form.base-url.label'), text('base_url', t('console.provider.form.base-url.placeholder')),
      { help: t('console.provider.form.base-url.help'), full: true }) : nothing}
    ${d.provider === 'cloudflare' ? field(st, side, 'cf_account_id', t('console.provider.form.cf-account.label'),
      text('cf_account_id', t('console.provider.form.cf-account.placeholder')), { full: true }) : nothing}
    ${field(st, side, 'api_key', t(compat ? 'console.provider.form.key.label.compat' : 'console.provider.form.key.label'), key,
      { full: true, required: !compat, help: compat ? t('console.provider.form.key.help.compat') : stored ? t('console.provider.form.key.help') : '' })}
    ${stored ? html`<div class="lpnote full">${icon('console-provider-check', { size: 13 })}<span><strong>${t('console.provider.form.key.stored.title')}</strong>
      ${t('console.provider.form.key.stored.body')} <button type="button" class="lplink" @click=${() => removeKey(side)}>${t('console.provider.form.key.remove')}</button></span></div>` : nothing}
    ${compat ? html`<div class="lpnote full"><span><strong>${t('console.provider.form.local.title')}</strong> ${t('console.provider.form.local.body')}</span></div>` : nothing}
  </div>`;
}
