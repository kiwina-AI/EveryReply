// Chat security: the visitor verification switch and its status, the
// Cloudflare Turnstile keys with every check's result in one place, the bot
// test frequency and how verification works.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { state } from '../lib/store.js';
import { loadScreen, slot } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { icon } from '../lib/icons.js';
import { modal } from '../shell/dialog.js';
import { SCREEN, ui, freshUi, editing, check, power, editKeys, typed, periodChange, openReset, confirmReset, copySite, resetFlow } from './security-flow.js';
import { statusOf, faultLines, whenText } from './security-result.js';

const ANALYTICS = 'https://dash.cloudflare.com/?to=/:account/turnstile';
const GUIDE = 'https://github.com/kiwina-AI/EveryReply/wiki/Chat-security';
const POLL_MS = 20000;
let poll = 0;

const ic = (name, size = 20) => icon('console-security-' + name, { size });
const read = (scope) => scope.call('/api/turnstile');
const tk = (k, v) => t('console.chat-security.' + k, v);

/** A sentence with its host shown in bold. */
function bold(key, value) {
  const [before, after = ''] = t(key, { host: '\u0000' }).split('\u0000');
  return html`${before}<strong>${value}</strong>${after}`;
}

function testButton(label, primary = false) {
  return html`<button type="button" class="sbutton ${primary ? 'primary' : ''}" data-test @click=${() => check('test')}>${ic('test', 16)} ${label}</button>`;
}

const cloudflareLink = (primary) => html`<a class="${primary ? 'sbutton primary' : 'slink'}" target="_blank" rel="noopener noreferrer" href=${ANALYTICS}>${tk('open-cloudflare')} ${ic('external', 14)}</a>`;
const resetLink = (danger) => html`<button type="button" class="slink ${danger ? 'dangerlink' : ''}" id="ts-resetlink" @click=${() => openReset(true)}>${tk('reset.link')}</button>`;

function technical(details) {
  if (!details) return nothing;
  return html`<details class="tech"><summary>${tk('technical-details')} ${ic('expand', 15)}</summary><p>${details}</p></details>`;
}

function stateNote(kind, title, detail) {
  return html`<div class="state-note ${kind}">${ic(kind === 'off' ? 'alert' : 'info', 18)}<div><strong>${title}</strong><p>${detail}</p></div></div>`;
}

function notice(tone, title, body, extra = nothing, id = '') {
  return html`<div class="snotice ${tone}" id=${id || nothing}><strong>${ic(tone === 'ok' ? 'passed' : tone === 'normal' ? 'info' : 'alert', 18)}${title}</strong>${body ? html`<p>${body}</p>` : nothing}${extra}</div>`;
}

const lastLine = (d) => html`<p class="detail">${d?.last_pass_at ? tk('status.last-verified', { when: whenText(d.last_pass_at) }) : tk('status.waiting')}</p>`;

/** The status area under the heading, and whether the area holds its own test button. */
function statusArea(d, u, status, form) {
  const last = d?.last_pass_at ? html`<p class="detail">${tk('status.last-verified', { when: whenText(d.last_pass_at) })}</p>` : nothing;
  const again = form ? tk('test.saved') : tk('test.again');
  let area = nothing, ownTest = false;
  if (status === 'off') area = stateNote('off', tk('status.off.title'), tk('status.off.detail'));
  else if (status === 'pending') area = stateNote('pending', tk('status.pending.title'), tk('status.pending.detail'));
  else if (status === 'missing') area = html`<p>${tk('status.key-missing')}</p>`;
  else if (status === 'outage') {
    ownTest = true;
    area = notice('warn', tk('status.outage.title'), `${tk('status.outage.chat')} ${tk('status.outage.resume')}`, html`<div class="srow">${testButton(form ? again : tk('test.try-again'))}</div>`);
  } else if (status === 'blocked' || status === 'fault') {
    ownTest = true;
    const f = faultLines(d.fault);
    const fix = f.fix ? html`<p>${bold(f.fix[0], f.fix[1])}</p>` : f.reason ? html`<p>${f.reason}</p>` : nothing;
    area = status === 'blocked'
      ? html`${notice('error', tk('status.blocked.title'), tk('status.blocked.detail', { count: String(d.refused_today ?? 0) }),
          html`${fix}${technical(f.details)}<div class="srow">${cloudflareLink(true)}${testButton(again)}</div>`, 'ts-fault')}${last}${resetLink(true)}`
      : html`${notice('warn', tk('status.fault.title'), '', html`${fix}${technical(f.details)}<div class="srow">${testButton(again)}${resetLink(false)}</div>`, 'ts-fault')}${last}`;
  } else if (u.cleared) area = html`<p class="detail">${tk('status.cleared')}</p><p class="detail">${tk('status.cleared-next')}</p>`;
  else if (u.feedback && !u.feedback.progress) {
    area = html`<div class="activity">${ic('clock', 17)}<div><strong>${tk('status.activity.title')}</strong><p>${d?.last_pass_at ? tk('status.last-verified', { when: whenText(d.last_pass_at) }) : tk('status.activity.waiting')}</p></div></div>`;
  } else area = lastLine(d);
  if (u.folded && ['outage', 'blocked', 'fault'].includes(status)) {
    const summary = { blocked: tk('status.blocked.title'), fault: tk('status.fold.fault'), outage: tk('status.outage.title') }[status];
    area = html`<details class="alert-summary"><summary class=${status === 'blocked' ? 'urgent' : ''}>${ic('alert', 16)}${summary}${ic('expand', 15)}</summary>${area}</details>`;
    ownTest = false;
  }
  return { area, ownTest };
}

function powerSwitch(d, u, status) {
  const on = d?.enabled === true || u.activating;
  const pending = on && status === 'pending';
  const label = pending ? t('console.chat-security.toggle.pending') : on ? t('console.chat-security.toggle.on') : t('console.chat-security.toggle.off');
  return html`<button type="button" id="ts-switch" role="switch" class="sswitch ${pending ? 'pending' : ''}" aria-checked=${on ? 'true' : 'false'}
    aria-label=${tk('verification.heading')} aria-describedby="ts-statusline" title=${on ? tk('switch.turn-off') : tk('switch.turn-on')}
    ?disabled=${!d || (u.busy && !u.activating)} @click=${power}>${label}<span class="track ${on ? 'active' : ''}"></span></button>`;
}

const cfMark = () => html`<img class="cfmark" src="/ui/assets/brand/cloudflare-mark.png" alt="" width="31" height="14">`;

function savedKeys(d, u) {
  return html`<div id="ts-saved" class=${u.matched ? 'matched' : ''}>
    <div class="keys-title">${cfMark()}<h3 id="ts-keys-heading">${tk('keys.heading')}</h3><button type="button" class="slink push" id="ts-editkeys" ?disabled=${u.busy} @click=${() => editKeys(true)}>${tk('keys.edit')}</button></div>
    <dl>
      <div><dt>${t('console.chat-security.turnstile.site-key.label')}</dt><dd><span id="ts-sitetext">${d.site_key}</span>
        <button type="button" class="iconbutton copy" aria-label=${tk('keys.copy-site')} data-copied=${tk('keys.copied')} @click=${(e) => copySite(e.currentTarget)}><span class="ico-copy">${ic('copy', 17)}</span><span class="ico-copied">${ic('copied', 17)}</span></button></dd></div>
      <div><dt>${t('console.chat-security.turnstile.secret-key.label')}</dt><dd><span class="lockico">${ic('lock', 16)}</span><span aria-hidden="true" class="dots">••••••••••••</span><span class="sr">${tk('keys.secret-hidden-label')}</span></dd></div>
    </dl>
    ${u.matched ? html`<p class="shint">${ic('lock', 15)}${tk('keys.secret-hidden')}</p>` : nothing}
  </div>`;
}

function keyForm(d, u) {
  const kept = Boolean(d?.secret_set);
  const err = (f) => (u.errors[f] || '').trim();
  return html`<form id="ts-keyform" autocomplete="off" novalidate @submit=${(e) => { e.preventDefault(); check(d?.enabled ? 'apply' : u.passedDraft ? 'apply' : 'enable'); }}>
    <div class="keys-title">${cfMark()}<h3 id="ts-keys-heading">${tk('keys.heading')}</h3>
      ${d?.site_key && kept ? html`<button type="button" class="slink push" id="ts-discard" aria-label=${tk('keys.discard-changes')} ?disabled=${u.busy} @click=${() => editKeys(false)}><span class="narrow">${tk('keys.discard')}</span><span class="wide">${tk('keys.discard-changes')}</span></button>` : nothing}</div>
    <div class="sfield"><label for="ts-site">${t('console.chat-security.turnstile.site-key.label')}</label>
      <input id="ts-site" placeholder=${t('console.chat-security.turnstile.key.placeholder')} spellcheck="false" autocapitalize="none" aria-describedby="ts-site-error"
        aria-invalid=${u.errors.site ? 'true' : 'false'} .value=${u.draftSite} ?disabled=${u.busy} @input=${(e) => typed('site', e.target.value)}>
      <p class="field-error" role="alert" id="ts-site-error">${err('site')}</p></div>
    <div class="sfield"><label for="ts-secret">${t('console.chat-security.turnstile.secret-key.label')}</label>
      <input id="ts-secret" type="password" autocomplete="new-password" spellcheck="false" autocapitalize="none" aria-describedby="ts-secret-error ts-secret-note"
        placeholder=${kept ? tk('keys.secret-placeholder-keep') : t('console.chat-security.turnstile.key.placeholder')}
        aria-invalid=${u.errors.secret ? 'true' : 'false'} .value=${u.draftSecret} ?disabled=${u.busy} @input=${(e) => typed('secret', e.target.value)}>
      <p class="field-error" role="alert" id="ts-secret-error">${err('secret')}</p>
      <p class="shint">${ic('lock', 15)}<span id="ts-secret-note">${kept ? tk('keys.secret-note.keep') : tk('keys.secret-note.new')}</span></p></div>
  </form>`;
}

function feedbackView(u) {
  const f = u.feedback;
  if (!f) return nothing;
  if (f.progress) {
    const elapsed = performance.now() - f.progress;
    return html`<div id="ts-feedback" class="snotice normal"><strong><span class="spin">${ic('test', 18)}</span>${tk('result.testing')}<span class="seconds">${tk('result.seconds', { n: String(Math.floor(elapsed / 1000)) })}</span></strong>
      <p>${tk('result.testing-detail')}</p><div class="progress" aria-hidden="true"><i style=${`width:${Math.min(100, elapsed / 200)}%`}></i></div></div>`;
  }
  return html`<div id="ts-feedback" class="snotice ${f.tone}"><strong>${ic(f.tone === 'ok' ? 'passed' : 'alert', 18)}${f.title}</strong><p>${f.body}</p>
    ${technical(f.details)}${f.cloudflare ? html`<div class="srow">${cloudflareLink(false)}</div>` : nothing}</div>`;
}

function verifyCard(d, u) {
  const form = editing(state);
  const status = statusOf(d, u);
  const { area, ownTest } = statusArea(d, u, status, form);
  const on = d?.enabled === true && !u.activating;
  const primary = u.passedDraft ? (on ? tk('keys.apply-tested') : tk('keys.enable')) : on ? tk('keys.test-apply') : tk('keys.test-enable');
  const savedTest = u.activating ? tk('test.saved') : status === 'pending' ? tk('test.run') : on ? tk('test.again') : tk('test.saved');
  const actions = form
    ? html`<div class="srow" id="ts-formactions"><button type="submit" form="ts-keyform" class="sbutton primary" id="ts-primary" ?disabled=${u.busy}>${primary}</button>
        ${u.passedDraft ? nothing : html`<button type="button" class="sbutton" id="ts-testonly" ?disabled=${u.busy} @click=${() => check('draft')}>${tk('keys.test-only')}</button>`}</div>
        ${u.passedDraft ? nothing : html`<p class="shint" id="ts-safety">${on ? tk('keys.safety.on') : tk('keys.safety.off')}</p>`}`
    : ownTest ? nothing : html`<div class="srow" id="ts-savedactions">${testButton(savedTest, status === 'pending' && !u.activating)}</div>`;
  return html`<section class="card verify" id="ts-verify" aria-labelledby="ts-title" aria-busy=${u.busy ? 'true' : 'false'}>
    <div class="status" id="ts-status">
      <div class="statushead"><div class="title-row"><span class="headicon">${ic('shield', 24)}</span><h2 id="ts-title">${tk('verification.heading')}</h2></div>${powerSwitch(d, u, status)}</div>
      <div id="ts-statusline">${area}</div>
    </div>
    <section id="ts-credentials" aria-labelledby="ts-keys-heading">${form || !d?.site_key ? keyForm(d, u) : savedKeys(d, u)}${feedbackView(u)}${actions}</section>
    <div class="statlink"><a class="slink" target="_blank" rel="noopener noreferrer" href=${ANALYTICS}>${ic('analytics', 17)}${tk('analytics-link')}${ic('external', 14)}</a></div>
  </section>`;
}

function periodCard(d, u) {
  const value = u.period ?? String(d?.ttl_minutes ?? 30);
  const one = Number(value) === 1;
  return html`<section class="card period" aria-labelledby="ts-duration">
    <div class="period-heading"><div class="title-row">${ic('clock', 21)}<h2 id="ts-duration"><label for="ts-period">${tk('period.heading')}</label></h2></div>
      <p id="ts-period-note">${tk('period.note')}</p></div>
    <div class="time-wrap"><input id="ts-period" class="periodinput" type="text" inputmode="numeric" .value=${value} ?disabled=${!d}
      aria-describedby="ts-period-note ts-unit ts-period-error" aria-invalid=${u.periodError ? 'true' : 'false'}
      @input=${(e) => periodChange(e.target.value, false)} @blur=${(e) => periodChange(e.target.value, true)} @keydown=${(e) => { if (e.key === 'Enter') e.target.blur(); }}>
      <span id="ts-unit">${tk(one ? 'period.unit.one' : 'period.unit.other')}</span></div>
    <p class="field-error" role="alert" id="ts-period-error">${u.periodError}</p>
  </section>`;
}

function aboutCard(d, u) {
  const open = u.aboutOpen ?? (Boolean(d) && !d.site_key && window.matchMedia('(min-width: 671px)').matches);
  const kase = (name, cls) => html`<div class="case"><span class="caseicon ${cls}">${ic(name, 20)}</span><div><h4>${tk(`about.${name}.title`)}</h4><p>${tk(`about.${name}.detail`)}</p></div></div>`;
  return html`<section class="card about"><details id="ts-about" ?open=${open} @toggle=${(e) => { ui(state).aboutOpen = e.target.open; }}>
    <summary><h2>${tk('about.heading')}</h2>${ic('expand', 18)}</summary>
    <div class="explanation"><p>${tk('about.lead')}</p>${kase('verified', 'ok')}${kase('unverified', '')}${kase('outage', '')}</div>
  </details></section>`;
}

export default {
  detail: false,
  load() {
    resetFlow();
    forSite().paint((s) => { slot(s, SCREEN).ui = freshUi(); });
    loadScreen(SCREEN, read);
    clearInterval(poll);
    poll = setInterval(() => {
      if (state.screen !== SCREEN) { clearInterval(poll); return; }
      if (document.visibilityState === 'visible' && !ui(state).busy) loadScreen(SCREEN, read, { quiet: true });
    }, POLL_MS);
  },
  headExtra() {
    return html`<a class="slink guide" id="ts-guide" target="_blank" rel="noopener noreferrer" href=${GUIDE}>${ic('guide', 18)}${tk('guide')}${ic('external', 14)}</a>`;
  },
  view(s) {
    const st = slot(s, SCREEN);
    const d = st.data, u = ui(s);
    if (u.editing === null && d && !u.draftSite && !u.busy) u.draftSite = d.site_key || '';
    return html`<div id="securitycard" class="slayout">${verifyCard(d, u)}${periodCard(d, u)}${aboutCard(d, u)}
      <div id="ts-testbox"></div><div id="ts-live" class="sr" aria-live="polite" aria-atomic="true">${u.live}</div>
      ${st.error ? html`<p class="hint bad">${st.error}</p>` : nothing}</div>`;
  },
  dialogs(s) {
    const u = ui(s);
    return html`<dialog id="ts-reset" class="sdialog" aria-labelledby="ts-reset-title" ${modal(u.resetOpen)} @close=${() => { if (ui(state).resetOpen) openReset(false); }}>
      <div class="title-row"><h2 id="ts-reset-title">${tk('reset.title')}</h2><button type="button" class="iconbutton push" aria-label=${tk('reset.close')} @click=${() => openReset(false)}>${ic('close', 20)}</button></div>
      <p>${tk('reset.what')}</p><p>${tk('reset.what-not')}</p>
      <div class="srow"><button type="button" class="sbutton" autofocus @click=${() => openReset(false)}>${tk('reset.keep')}</button><button type="button" class="sbutton danger" id="ts-confirmreset" @click=${confirmReset}>${tk('reset.confirm')}</button></div>
    </dialog>`;
  },
};
