// The sign-in view. Its state lives in state.signin; a good
// sign-in reloads the console, which lands on the screen the address names.
import { html, nothing } from './lib/lit.js';
import { t } from './lib/t.js';
import { api } from './lib/net.js';
import { ssoStart } from './lib/sso-address.js';
import { state, update } from './lib/store.js';

let countdown = 0;
const set = (patch) => update((s) => Object.assign(s.signin, patch));

function stopCountdown() { clearInterval(countdown); countdown = 0; }

function startCountdown(lead, seconds) {
  stopCountdown();
  let left = seconds;
  const paint = () => set({ error: left > 0 ? t(left === 1 ? 'signin.error.rate-limited.countdown.one' : 'signin.error.rate-limited.countdown.other', { lead, seconds: left })
    : t('signin.error.rate-limited.ready', { lead }) });
  paint();
  countdown = setInterval(() => { left -= 1; paint(); if (left <= 0) stopCountdown(); }, 1000);
}

async function submit(e) {
  e.preventDefault();
  const email = /** @type {HTMLInputElement} */ (document.getElementById('email')).value;
  const pw = /** @type {HTMLInputElement} */ (document.getElementById('password'));
  set({ busy: true });
  try {
    await api('/api/login', { method: 'POST', body: { email, password: pw.value }, auth: false });
    location.reload();
  } catch (err) {
    pw.value = '';
    stopCountdown();
    if (err.status === 429) {
      set({ busy: false });
      startCountdown(err.body?.error || t('signin.error.rate-limited.default'), Number(err.body?.retry_after) || 60);
    } else if (err.status === 0 || err.status >= 500) set({ busy: false, error: t('signin.error.server') });
    else set({ busy: false, error: t('signin.error.wrong-credentials'), help: true });
    pw.focus();
  }
}

function typing() { if (state.signin.error) { stopCountdown(); set({ error: '' }); } }

/** Loads the providers offered for single sign-on. */
export async function loadSso() {
  try {
    const r = await api('/api/sso', { auth: false });
    if (r?.enabled) set({ providers: r.providers || [] });
  } catch (err) { set({ providers: [] }); }
}

function brandButton(p) {
  const mark = p.id === 'google' ? 'google' : 'microsoft';
  return html`<button type="button" class="brandbtn ${p.id === 'google' ? 'gbtn' : 'msbtn'}" @click=${() => location.assign(ssoStart(p.id, 'signin'))}>
    <img src=${'/ui/assets/brand/' + mark + '-mark.svg'} alt="" width=${p.id === 'google' ? 18 : 21} height=${p.id === 'google' ? 18 : 21}>
    <span class="brandtext">${t('signin.sso.button', { verb: t('signin.sso.verb'), provider: t('signin.sso.provider.' + p.id) })}</span></button>`;
}

/** The setup-link help, with the command it names set as code. */
const helpText = () => t('signin.help.setup-link').split(/(docker compose logs app)/).map((part, i) => (i % 2 ? html`<code>${part}</code>` : part));

export function signinView(s) {
  const g = s.signin;
  const mark = t('signin.brand.mark');
  return html`<div class="signin"><form id="signinform" autocomplete="on" @submit=${submit}>
    <div class="mark"><img src="/ui/assets/brand/kiwina-mark-44.png" alt="" width="28" height="28"><h1><i>${mark}</i>${t('signin.brand.title').slice(mark.length)}</h1></div>
    <p class="hint">${t('signin.subtitle')}</p>
    <label for="email">${t('signin.form.email.label')}</label>
    <input id="email" type="text" inputmode="email" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="username" required autofocus @input=${typing}>
    <label for="password">${t('signin.form.password.label')}</label>
    <input id="password" type="password" autocomplete="current-password" required @input=${typing}>
    <p id="signinerr" class="err" role="alert">${g.error || nothing}</p>
    <button type="submit" ?disabled=${g.busy}>${t('signin.form.submit')}</button>
    <div class="ssoalt" id="ssoalt" ?hidden=${!(g.providers || []).length}>${(g.providers || []).map(brandButton)}</div>
    <p class="hint small" id="signinhelp" ?hidden=${!g.help}>${helpText()}</p>
  </form></div>`;
}
