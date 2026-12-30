// System: version, uptime, the Server Address in its five
// states, and the restart control. The read is stored under 'system', the
// record the sidebar dot is derived from.
import { html, nothing } from '../lib/lit.js';
import { t, tn } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { api } from '../lib/net.js';
import { loadScreen, slot } from '../lib/screen.js';
import { restartServer } from '../lib/restart.js';
import { refreshLlm } from '../lib/llm.js';
import { focusQuietly } from '../lib/focus.js';
import { forSite } from '../lib/site.js';

const SCREEN = 'system';
const read = (scope) => scope.call('/api/system');

function forHowLong(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  if (s < 60) return t('console.system.uptime.less-than-minute');
  if (s < 3600) return tn('console.system.uptime.minutes', Math.floor(s / 60), { n: Math.floor(s / 60) });
  if (s < 86400) return tn('console.system.uptime.hours', Math.floor(s / 3600), { n: Math.floor(s / 3600) });
  return tn('console.system.uptime.days', Math.floor(s / 86400), { n: Math.floor(s / 86400) });
}

const patch = (fields) => forSite().paint((s) => Object.assign(slot(s, SCREEN), fields));
const field = () => /** @type {HTMLInputElement} */ (document.getElementById('sys-puburl'));

function edit() {
  patch({ editing: true, refused: '', typed: null });
  requestAnimationFrame(() => { const el = field(); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
}

function cancel() {
  patch({ editing: false, refused: '', typed: null });
  requestAnimationFrame(() => focusQuietly(document.getElementById('sys-pubeditbtn')));
}

async function save(current) {
  const url = field().value.trim();
  if (current && !confirm(t('console.system.server-address.confirm-change'))) return;
  const scope = forSite();
  scope.paint((s) => { slot(s, SCREEN).saving = true; });
  try {
    const r = await scope.call('/api/system/public-url', { method: 'POST', body: { url } });
    scope.paint((s) => { const st = slot(s, SCREEN); Object.assign(st.data, r); Object.assign(st, { editing: false, refused: '', typed: null }); });
  } catch (err) {
    scope.paint((s) => { slot(s, SCREEN).refused = err.message || t('console.system.server-address.error.scheme'); });
  }
  scope.paint((s) => { slot(s, SCREEN).saving = false; });
}

async function restart() {
  if (!confirm(t('console.system.restart.confirm'))) return;
  const scope = forSite();
  const say = (text, tone = '') => scope.paint((s) => { slot(s, SCREEN).notes.restart = text ? { text, tone } : null; });
  say(t('console.system.restart.restarting'));
  await restartServer({
    onRefused: (message) => say(message, 'bad'),
    onTimeout: () => say(t('console.system.restart.timeout'), 'bad'),
    onBack: (version) => { say(t('console.system.restart.back', { version }), 'ok'); loadScreen(SCREEN, read, { quiet: true }); refreshLlm(); },
  });
}

function address(st) {
  const d = st.data;
  if (!d) return nothing;
  const has = !!d.public_url;
  const editing = !d.public_url_locked && (!has || st.editing);
  if (!editing) {
    return html`<div class="publine" id="sys-pubshow"><span class="mono" id="sys-public">${d.public_url}</span>${d.public_url_locked ? nothing
      : html`<button type="button" id="sys-pubeditbtn" @click=${edit}>${t('console.system.public-url.edit-button')}</button>`}</div>
      ${d.public_url_warn ? html`<div id="sys-pubwarn">${t('console.system.public-url.not-fqdn-warning')}</div>` : nothing}`;
  }
  const value = st.typed ?? (has ? d.public_url : '');
  const msg = st.refused || (!has ? t('console.system.server-address.missing') : '');
  const unchanged = value.trim() === (d.public_url || '') || !value.trim();
  return html`<div class="publine" id="sys-pubedit"><input id="sys-puburl" type="url" placeholder=${t('console.system.public-url.placeholder')}
      .value=${value} aria-invalid=${msg ? 'true' : 'false'} aria-describedby="sys-pubmsg"
      @input=${(e) => patch({ typed: e.target.value })}
      @keydown=${(e) => { if (e.key === 'Enter' && !unchanged) save(has); if (e.key === 'Escape' && has) cancel(); }}>
    <button type="button" id="sys-pubsave" ?disabled=${unchanged || st.saving} @click=${() => save(has)}>${st.saving ? t('console.system.server-address.save.busy') : t('console.system.public-url.save-button')}</button>
    ${has ? html`<button type="button" id="sys-pubcancel" @click=${cancel}>${t('console.system.public-url.cancel-button')}</button>` : nothing}</div>
    ${msg ? html`<p id="sys-pubmsg" role="alert">${icon('console-system-alert-circle')}<span id="sys-pubmsgtext">${msg}</span></p>` : nothing}`;
}

export default {
  detail: false,
  load() { loadScreen(SCREEN, read); },
  view(s) {
    const st = slot(s, SCREEN);
    const d = st.data;
    const note = st.notes.restart;
    return html`<div id="systemcard">
      <section class="card"><h2>${t('console.system.installation.heading')}</h2>
        <table id="sys-table"><tbody>
          <tr><td>${t('console.system.version.label')}</td><td id="sys-version">${d ? t('console.system.version', { version: d.version }) : nothing}</td></tr>
          <tr><td>${t('console.system.uptime.label')}</td><td id="sys-uptime">${d ? forHowLong(d.uptime_s) : nothing}</td></tr>
          <tr id="sys-pubrow"><td>${t('console.system.public-url.label')}</td><td>${address(st)}</td></tr>
        </tbody></table>${st.error ? html`<p class="hint bad">${st.error}</p>` : nothing}</section>
      <section class="card"><h2>${t('console.system.restart.heading')}</h2><p class="hint">${t('console.system.restart.hint')}</p>
        ${d && !d.restartable ? html`<div class="notice" id="sys-nosuper"><b>${t('console.system.restart.unavailable.title')}</b><span id="sys-nosupermsg">${d.supervised_note}</span></div>` : nothing}
        <div class="row"><button type="button" id="sys-restart" class="danger" ?disabled=${!d || !d.restartable || !!note} @click=${restart}>${t('console.system.restart.button')}</button>
          <span class="hint" id="sys-restartmsg">${note ? html`<span class=${note.tone}>${note.text}</span>` : nothing}</span></div></section>
    </div>`;
  },
};
