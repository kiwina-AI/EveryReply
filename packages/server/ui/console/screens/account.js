// Account: password, single sign-on, automatic sign-out and
// sign-out. A saved idle period is applied at once through setPeriod().
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { request } from '../lib/net.js';
import { setPeriod } from '../lib/idle.js';
import { loadScreen, slot, noteView } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { ssoStart } from '../lib/sso-address.js';
import { autosave, seed, isSeeded, savedClass } from '../lib/autosave.js';

const SCREEN = 'password';

async function read(scope) {
  const [sso, idle] = await Promise.all([scope.call('/api/sso/status'), scope.call('/api/session-timeout')]);
  scope.paint((s) => seed(s, SCREEN, 'idle', String(idle.minutes)));
  return { sso, idle };
}

const saveIdle = autosave(SCREEN, 'idle', async (scope, value) => {
  const r = await scope.call('/api/session-timeout', { method: 'PUT', body: { minutes: String(value).trim() } });
  setPeriod(r.idle_timeout_ms, r.idle_warn_ms);
  scope.paint((s) => { const st = slot(s, SCREEN); if (st.data) st.data.idle = r; st.notes.idlesaved = { text: t('console.account.idle.saved'), tone: '' }; });
  return String(r.minutes);
});

function setMsg(scope, text, tone) { scope.paint((s) => { slot(s, SCREEN).notes.pw = text ? { text, tone } : null; }); }

async function changePassword(hasPassword) {
  const scope = forSite();
  const v = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id))?.value ?? '';
  const [cur, next, again] = [v('pwcur'), v('pwnew'), v('pwnew2')];
  if (next !== again) { setMsg(scope, t('console.account.password.error.mismatch'), 'bad'); document.getElementById('pwnew2')?.focus(); return; }
  scope.paint((s) => { slot(s, SCREEN).pwbusy = true; });
  try {
    const r = await scope.call('/api/password', { method: 'POST', body: hasPassword ? { current_password: cur, new_password: next } : { new_password: next } });
    setMsg(scope, t(r.first ? 'console.account.password.set' : 'console.account.password.changed'), 'ok');
    for (const id of ['pwcur', 'pwnew', 'pwnew2']) { const el = /** @type {HTMLInputElement} */ (document.getElementById(id)); if (el && scope.live()) el.value = ''; }
    loadScreen(SCREEN, read, { quiet: true });
  } catch (err) { setMsg(scope, err.message || t('console.account.password.error.default'), 'bad'); }
  scope.paint((s) => { slot(s, SCREEN).pwbusy = false; });
}

function signOut() {
  request('/api/logout', { method: 'POST' }).catch(() => null).finally(() => location.assign(location.pathname));
}

function signedIn(email) {
  const [before, after] = t('console.account.signed-in-as').split('{email}');
  return html`${before}<strong id="whoami">${email}</strong>${after}`;
}

function sso(d) {
  const configured = (d?.providers || []).filter((p) => p.configured);
  if (!configured.length) return html`<p class="hint ssonone">${t('console.account.sso.not-configured')}</p>`;
  // One provider per account: while one is connected, no other offers Connect.
  return configured.map((p) => html`<div class="row ssorow"><span class="ssoname">${t('signin.sso.provider.' + p.id)}</span>${d.linked?.provider === p.id
    ? html`<span class="pill">${t('console.account.sso.connected')}</span>`
    : d.linked ? nothing
      : html`<button type="button" @click=${() => location.assign(ssoStart(p.id, 'link'))}>${t('console.account.sso.connect')}</button>`}</div>`);
}

export default {
  detail: false,
  load() { loadScreen(SCREEN, read); },
  view(s) {
    const st = slot(s, SCREEN);
    const d = st.data;
    const hasPassword = d ? d.sso.has_password !== false : true;
    const type = st.reveal ? 'text' : 'password';
    const busy = !d || st.pwbusy;
    return html`<section class="card" id="account"><div id="acct-password">
      <p class="hint acctwho">${signedIn(s.me?.email || '')}</p>
      <h3>${t('console.account.password.heading')}</h3>
      <p class="hint"><span id="pwstate">${hasPassword ? nothing : t('console.account.password.state.none')}</span>${t('console.account.password.rules')}</p>
      <div class="row acctrow">${hasPassword ? html`<input id="pwcur" type=${type} autocomplete="current-password" placeholder=${t('console.account.password.current.placeholder')} ?disabled=${busy}>` : nothing}
        <input id="pwnew" type=${type} autocomplete="new-password" placeholder=${t('console.account.password.new.placeholder')} ?disabled=${busy}>
        <input id="pwnew2" type=${type} autocomplete="new-password" placeholder=${t('console.account.password.confirm.placeholder')} ?disabled=${busy}>
        <button type="button" id="pwsave" ?disabled=${busy} @click=${() => changePassword(hasPassword)}>${t(hasPassword ? 'console.account.password.save.change' : 'console.account.password.save.set')}</button></div>
      <label class="pick acctreveal"><input type="checkbox" id="pwreveal" .checked=${!!st.reveal} @change=${(e) => forSite().paint((x) => { slot(x, SCREEN).reveal = e.target.checked; })}>${t('console.account.password.reveal')}</label>
      <p class="hint" id="pwmsg">${noteView(st.notes.pw)}${st.error || nothing}</p>
      <h3 class="accth">${t('console.account.sso.heading')}</h3><p class="hint">${t('console.account.sso.hint')}</p>
      <div id="ssobox">${d ? sso(d.sso) : nothing}</div><p class=${s.ui.ssoMsg ? 'hint bad' : 'hint'} id="ssomsg">${s.ui.ssoMsg || ''}</p>
      <h3 class="accth">${t('console.account.idle.heading')}</h3><p class="hint">${t('console.account.idle.hint')}</p>
      <div class="row acctidle"><input id="idlemins" type="number" min="0" max="1440" step="1" aria-label=${t('console.account.idle.minutes.aria-label')}
        class=${savedClass(st, 'idle')} .value=${d ? String(d.idle.minutes) : ''} ?disabled=${!isSeeded(st, 'idle')}
        @input=${saveIdle.input} @blur=${saveIdle.blur}><span class="hint lunit">${t('console.account.idle.minutes.unit')}</span></div>
      <p class="hint ${st.notes.idle?.tone === 'bad' ? 'bad' : ''}" id="idlemsg">${st.notes.idle ? st.notes.idle.text : noteView(st.notes.idlesaved)}</p>
      <div class="row acctout"><button type="button" class="danger" id="signout" @click=${signOut}>${t('console.account.sign-out-button')}</button></div>
    </div></section>`;
  },
};
