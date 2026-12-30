// Chat security actions: one check shared by the switch, Test and enable, Test
// and apply, Test only and the test buttons; every outcome is one feedback
// record in the screen's state, shown in one place under the keys.
import { t } from '../lib/t.js';
import { state } from '../lib/store.js';
import { slot } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { challenge } from './security-check.js';
import { focusQuietly } from '../lib/focus.js';
import { failureOf } from './security-result.js';

export const SCREEN = 'security';
const FLASH_MS = 6000;
const TICK_MS = 125;
const PERIOD_SAVE_MS = 650;
let ticker = 0;
let flash = 0;
let periodTimer = 0;
let run = 0;

/** The screen's own state beside the reading: the panel, the drafts and the feedback. */
export function ui(s) {
  const st = slot(s, SCREEN);
  if (!st.ui) st.ui = freshUi();
  return st.ui;
}

export function freshUi() {
  return { editing: null, draftSite: '', draftSecret: '', passedDraft: false, matched: false, activating: false, busy: false,
    feedback: null, folded: false, cleared: false, errors: {}, period: null, periodError: '', live: '', resetOpen: false, aboutOpen: null };
}

const paint = (scope, fn) => scope.paint((s) => fn(ui(s), slot(s, SCREEN)));
const data = () => slot(state, SCREEN).data;
const hasKeys = (d) => Boolean(d?.site_key && d?.secret_set);

/** Whether the keys form shows: chosen by the operator, else while a key is missing. */
export function editing(s) {
  const u = ui(s), d = slot(s, SCREEN).data;
  return u.editing ?? !hasKeys(d);
}

function stopTicker() { clearInterval(ticker); ticker = 0; }

function feedback(scope, f, live) {
  clearTimeout(flash);
  paint(scope, (u) => { u.feedback = f; if (live) u.live = live; });
}

export function clearFeedback(scope = forSite()) {
  clearTimeout(flash);
  paint(scope, (u) => { u.feedback = null; });
}

function passed(scope, body, activated) {
  feedback(scope, { tone: 'ok', title: t('console.chat-security.result.passed'), body }, `${t('console.chat-security.result.passed')} ${body}`);
  if (activated) flash = setTimeout(() => clearFeedback(scope), FLASH_MS);
}

/** Field errors for the keys form; empty when the form may be sent. */
export function fieldErrors(site, secret, secretSaved, requireValue) {
  const errors = {};
  if (requireValue && !site) errors.site = t('console.chat-security.keys.error.site-missing');
  else if (/\s/.test(site)) errors.site = t('console.chat-security.keys.error.site-spaces');
  if (requireValue && !secret && !secretSaved) errors.secret = t('console.chat-security.keys.error.secret-missing');
  else if (/\s/.test(secret)) errors.secret = t('console.chat-security.keys.error.secret-spaces');
  return errors;
}

/**
 * One check. action: 'enable' (the switch, or Test and enable), 'apply' (Test and apply,
 * Enable verification, Apply tested keys), 'draft' (Test only) or 'test' (the saved keys).
 */
export async function check(action) {
  const scope = forSite();
  const u = ui(state), d = data();
  if (u.busy) return;
  const form = editing(state);
  const toForm = action === 'apply' || action === 'draft' || (action === 'enable' && form);
  const wasOn = d?.enabled === true;
  const enabling = !wasOn && (action === 'enable' || action === 'apply');
  if (toForm) {
    const errors = fieldErrors(u.draftSite.trim(), u.draftSecret.trim(), Boolean(d?.secret_set), true);
    paint(scope, (x) => { x.errors = errors; });
    if (Object.keys(errors).length) { clearFeedback(scope); focusField(errors.site ? 'ts-site' : 'ts-secret'); return; }
  } else if (!hasKeys(d)) {
    paint(scope, (x) => { x.editing = true; x.errors = fieldErrors(d?.site_key || '', '', Boolean(d?.secret_set), true); });
    return;
  }
  const body = {};
  if (toForm) { body.site_key = u.draftSite.trim(); if (u.draftSecret.trim()) body.secret = u.draftSecret.trim(); }
  if (toForm && action !== 'draft') body.apply = true;
  if (enabling) body.enable = true;
  const mine = ++run;
  const started = performance.now();
  paint(scope, (x) => { x.busy = true; x.activating = enabling; x.folded = !enabling && action !== 'draft' && !toForm ? true : x.folded; if (enabling) x.cleared = false; });
  feedback(scope, { tone: 'normal', progress: started }, `${t('console.chat-security.result.testing')}. ${t('console.chat-security.result.testing-detail')}`);
  stopTicker();
  ticker = setInterval(() => paint(scope, () => {}), TICK_MS);
  let r;
  try {
    if (toForm && u.passedDraft && action === 'apply') r = await scope.lasting().call('/api/turnstile/test', { method: 'POST', body });
    if (!r?.ok) {
      const proof = await challenge(toForm ? body.site_key : d.site_key);
      if (mine !== run) return;
      r = await scope.lasting().call('/api/turnstile/test', { method: 'POST', body: { ...body, ...proof } });
      r.code = proof.error_code || '';
    }
  } catch (err) {
    r = { ok: false, unanswered: err.status === 0 || !err.status, error: err.message, field: err.body?.field };
  }
  stopTicker();
  if (mine !== run) { if (r?.ok && enabling) await scope.lasting().call('/api/turnstile', { method: 'PUT', body: { enabled: false } }).catch(() => {}); return; }
  paint(scope, (x, st) => { x.busy = false; x.activating = false; if (r.ok) { const { ok, code, ...fresh } = r; st.data = fresh; } });
  if (!r.ok) { failed(scope, r, { toForm, enabling, wasOn, savedKeys: hasKeys(d) }); return; }
  if (action === 'draft') {
    paint(scope, (x) => { x.passedDraft = true; });
    passed(scope, t(wasOn ? 'console.chat-security.result.current-in-use' : 'console.chat-security.result.still-off'), false);
    return;
  }
  if (toForm) {
    paint(scope, (x) => { Object.assign(x, { editing: false, matched: true, passedDraft: false, draftSecret: '', folded: false, cleared: false }); });
    passed(scope, t(wasOn ? 'console.chat-security.result.updated' : 'console.chat-security.result.on'), !wasOn);
    return;
  }
  paint(scope, (x) => { x.folded = false; x.cleared = false; });
  passed(scope, t(form ? 'console.chat-security.result.saved-passed' : enabling || wasOn ? 'console.chat-security.result.on' : 'console.chat-security.result.still-off'), enabling);
}

function failed(scope, r, o) {
  const f = failureOf(r, { host: location.hostname });
  const effect = o.enabling ? 'switched-off' : o.wasOn ? (o.toForm ? 'unchanged' : 'still-on') : 'still-off';
  let body = `${f.detail ? f.detail + ' ' : ''}${t('console.chat-security.result.' + effect)}`;
  if (data()?.degraded && f.kind === 'offline') body = `${t('console.chat-security.status.outage.chat')} ${t('console.chat-security.fail.retry')}`;
  if (o.toForm && o.wasOn && o.savedKeys) body = `${f.detail ? f.detail + ' ' : ''}${t('console.chat-security.result.saved-in-use')}`;
  feedback(scope, { tone: 'error', title: f.title, body, details: f.details, cloudflare: f.kind === 'host' }, `${f.title} ${body}`);
  if (o.toForm && f.field) {
    paint(scope, (x) => { x.errors = f.field === 'both' ? { site: ' ', secret: ' ' } : { [f.field]: ' ' }; });
    focusField(f.field === 'secret' ? 'ts-secret' : 'ts-site');
  }
}

function focusField(id) { queueMicrotask(() => focusQuietly(document.getElementById(id))); }

/** The switch: off at once (a running activation is cancelled), on through a check. */
export async function power() {
  const scope = forSite();
  const u = ui(state), d = data();
  const on = d?.enabled === true || u.activating;
  if (!on) { await check('enable'); return; }
  run += 1;
  stopTicker();
  paint(scope, (x) => { x.busy = false; x.activating = false; if (!hasKeys(d)) x.editing = true; x.live = t('console.chat-security.result.turned-off'); });
  clearFeedback(scope);
  try {
    const fresh = await scope.lasting().call('/api/turnstile', { method: 'PUT', body: { enabled: false } });
    paint(scope, (x, st) => { st.data = fresh; });
  } catch (err) {
    feedback(scope, { tone: 'error', title: t('console.chat-security.fail.server.title'), body: t('console.chat-security.fail.retry') });
  }
}

export function editKeys(open) {
  const scope = forSite(), d = data();
  clearFeedback(scope);
  paint(scope, (x) => { Object.assign(x, { editing: open, passedDraft: false, matched: false, draftSite: d?.site_key || '', draftSecret: '', errors: {} }); });
  focusField(open ? 'ts-site' : 'ts-editkeys');
}

/** A key typed: the tested draft no longer stands and its field is checked as typed. */
export function typed(field, value) {
  const scope = forSite(), d = data();
  clearFeedback(scope);
  paint(scope, (x) => {
    x[field === 'site' ? 'draftSite' : 'draftSecret'] = value;
    x.passedDraft = false;
    const e = fieldErrors(field === 'site' ? value : '', field === 'secret' ? value : '', Boolean(d?.secret_set), false);
    x.errors = { ...x.errors, [field]: e[field] || '' };
  });
}

/** Bot test frequency: saved after a pause in typing, and when the field is left. */
export function periodChange(text, left) {
  const scope = forSite(), d = data();
  clearTimeout(periodTimer);
  const current = Number(d?.ttl_minutes ?? 30);
  const n = Number(text);
  const valid = /^[0-9]+$/.test(text) && n >= 1 && n <= 1440;
  paint(scope, (x) => { x.period = left && valid ? String(n) : text; x.periodError = valid ? '' : tnError(current); });
  if (!valid || n === current) return;
  const save = async () => {
    try {
      const fresh = await scope.lasting().call('/api/turnstile', { method: 'PUT', body: { ttl_minutes: n } });
      paint(scope, (x, st) => { st.data = fresh; });
    } catch (err) { paint(scope, (x) => { x.periodError = err.message; }); }
  };
  if (left) save(); else periodTimer = setTimeout(save, PERIOD_SAVE_MS);
}

function tnError(count) {
  return t(count === 1 ? 'console.chat-security.period.error.one' : 'console.chat-security.period.error.other', { count: String(count) });
}

export function openReset(open) { forSite().paint((s) => { ui(s).resetOpen = open; }); }

/** Clear alert and reset activity, after the dialog. */
export async function confirmReset() {
  const scope = forSite();
  paint(scope, (x) => { x.resetOpen = false; });
  try {
    const fresh = await scope.call('/api/turnstile/fault', { method: 'DELETE' });
    clearFeedback(scope);
    paint(scope, (x, st) => { st.data = fresh; x.cleared = true; x.folded = false; x.live = t('console.chat-security.reset.done'); });
  } catch (err) {
    feedback(scope, { tone: 'error', title: t('console.chat-security.fail.server.title'), body: t('console.chat-security.fail.retry') });
  }
}

/** Copies the site key; where the clipboard refuses, the text is selected for the operator. */
export async function copySite(button) {
  const scope = forSite();
  const value = data()?.site_key || '';
  try { await navigator.clipboard.writeText(value); } catch (err) {
    const range = document.createRange();
    range.selectNodeContents(/** @type {Node} */ (document.getElementById('ts-sitetext')));
    const sel = window.getSelection();
    sel?.removeAllRanges(); sel?.addRange(range);
    paint(scope, (x) => { x.live = t('console.chat-security.keys.copy-selected'); });
    return;
  }
  button.classList.add('confirmed');
  paint(scope, (x) => { x.live = t('console.chat-security.keys.copied'); });
  setTimeout(() => button.classList.remove('confirmed'), 1550);
}

/** Leaves the screen's actions idle when the operator comes back. */
export function resetFlow() { run += 1; stopTicker(); clearTimeout(flash); clearTimeout(periodTimer); }
