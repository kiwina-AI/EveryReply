// Limits: spending limit, questions per visitor, and which
// answers are served once the budget is spent. Fields save automatically.
import { html, nothing } from '../lib/lit.js';
import { t, tn } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { loadScreen, slot, noteView } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { autosave, seed, isSeeded, savedClass } from '../lib/autosave.js';
import { settingName } from '../lib/setting-name.js';
import { money } from '../lib/format.js';

const SCREEN = 'limits';
const CURRENCIES = ['usd', 'eur', 'gbp'];


/** The three spend controls as one value, read when the person types. */
function spendValue() {
  const v = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id))?.value ?? '';
  return JSON.stringify({ amount: v('lim-amount').trim(), currency: v('lim-currency'), window: v('lim-window') });
}

/** The spending row as the screen shows a stored ceiling: the form every save is compared in. @param {any} d */
function storedSpend(d) {
  const sp = d?.spend;
  return JSON.stringify({ amount: sp ? Number(sp.amount).toFixed(2) : '', currency: sp?.currency || 'USD', window: sp?.window || 'day' });
}

/** The visitor limit as the screen shows the stored value. @param {any} d */
function storedVisitor(d) { return d?.questions_per_visitor == null ? '' : String(d.questions_per_visitor); }

function seedAll(s, d) {
  seed(s, SCREEN, 'spend', storedSpend(d));
  seed(s, SCREEN, 'visitor', storedVisitor(d));
}

async function put(scope, body) {
  const d = await scope.call('/api/limits', { method: 'PUT', body });
  scope.paint((s) => { slot(s, SCREEN).data = d; });
  return d;
}

const saveSpend = autosave(SCREEN, 'spend', async (scope, value) => {
  const v = JSON.parse(value);
  return storedSpend(await put(scope, { spend: v.amount === '' ? null : { amount: Number(v.amount), currency: v.currency, window: v.window } }));
});
const saveVisitor = autosave(SCREEN, 'visitor', async (scope, value) => storedVisitor(await put(scope, { questions_per_visitor: String(value).trim() })));
const spendEvent = () => ({ target: { value: spendValue() } });

async function choose(on) {
  const scope = forSite();
  try { await put(scope, { backup_when_spent: on }); scope.paint((s) => { slot(s, SCREEN).notes.backup = null; }); } catch (err) {
    scope.paint((s) => { slot(s, SCREEN).notes.backup = { text: err.message || t('console.limits.backup.error.default'), tone: 'bad' }; });
  }
}

function spendState(d) {
  const sp = d?.spend;
  if (!sp) return t('console.limits.spend.state.none');
  const env = d.spend_source === 'environment' ? '-env' : '';
  return t(`console.limits.spend.state.${sp.window === 'month' ? 'monthly' : 'daily'}${env}`, { amount: money(sp.amount, sp.currency) });
}

function visitorState(d) {
  const n = d?.questions_per_visitor;
  if (!n) return t('console.limits.visitor.state.none');
  return tn('console.limits.visitor.state', n);
}

function backupWhy(d) {
  if (d?.backup_available) return t('console.limits.backup.note.available');
  const miss = (d?.backup_missing || []).map(settingName);
  if (!miss.length) return t('console.limits.backup.note.none');
  return tn('console.limits.backup.note.missing', miss.length, { missing: miss.join(t('console.limits.backup.note.missing.joiner')) });
}

const head = (ico, h, hint, note) => html`<div class="lhead"><div class="lhl"><span class="licon">${icon(ico)}</span>
  <div class="ltext"><h2>${h}</h2><p class="hint">${hint}</p></div></div>${note || nothing}</div>`;
const lnote = (ico, b, span) => html`<div class="lnote">${icon(ico)}<div><b>${b}</b><span>${span}</span></div></div>`;

function option(id, cls, sel, disabled, title, hint, why, whyIcon, on) {
  return html`<button type="button" class="lopt ${cls} ${sel ? 'sel' : ''}" id=${id} role="radio" aria-checked=${sel ? 'true' : 'false'}
    ?disabled=${disabled} @click=${() => choose(on)}><span class="r"><i></i></span>
    <span class="lbody2"><b>${title}</b><span class="hint">${hint}</span><span class="why">${icon(whyIcon)}<span class="hint">${why}</span></span></span></button>`;
}

export default {
  detail: false,
  load() {
    loadScreen(SCREEN, async (scope) => {
      const d = await scope.call('/api/limits');
      scope.paint((s) => seedAll(s, d));
      return d;
    });
  },
  view(s) {
    const st = slot(s, SCREEN);
    const d = st.data;
    const sp = d?.spend;
    const seeded = isSeeded(st, 'spend');
    // A ceiling set by the server environment is read-only in every part: amount, currency and period alike.
    const spendLocked = !seeded || d?.spend_source === 'environment';
    return html`<div id="limitscard">
      <section class="card">${head('console-limits-spending', t('console.limits.spend.heading'), t('console.limits.spend.hint'),
        lnote('console-limits-note', spendState(d), t('console.limits.spend.note')))}
        <div class="lbody"><label class="field lfield" style="max-width:420px"><span>${t('console.limits.spend.field.label')}</span>
          <span class="row" style="gap:8px"><input id="lim-amount" type="number" step="0.01" placeholder=${t('console.limits.spend.field.placeholder')}
            class=${savedClass(st, 'spend')} .value=${sp ? Number(sp.amount).toFixed(2) : ''} ?disabled=${spendLocked}
            @input=${() => saveSpend.input(spendEvent())} @blur=${saveSpend.blur}>
          <select id="lim-currency" aria-label=${t('console.limits.spend.currency.aria-label')} ?disabled=${spendLocked}
            @change=${() => saveSpend.change(spendEvent())}>${CURRENCIES.map((c) => html`<option value=${c.toUpperCase()}
            ?selected=${(sp?.currency || 'USD') === c.toUpperCase()}>${t('console.limits.spend.currency.option-' + c)}</option>`)}</select>
          <select id="lim-window" aria-label=${t('console.limits.spend.period.aria-label')} ?disabled=${spendLocked}
            @change=${() => saveSpend.change(spendEvent())}>${['day', 'month'].map((w) => html`<option value=${w}
            ?selected=${(sp?.window || 'day') === w}>${t('console.limits.spend.period.' + w)}</option>`)}</select></span></label>
          <p class="hint bad" id="lim-amount-error">${noteView(st.notes.spend)}${st.error || nothing}</p></div></section>
      <section class="card">${head('console-limits-questions-per-visitor', t('console.limits.visitor.heading'), t('console.limits.visitor.hint'),
        lnote('console-limits-note-2', visitorState(d), t('console.limits.visitor.note')))}
        <div class="lbody"><label class="field lfield lvisitor"><span>${t('console.limits.visitor.field.label')}</span>
          <span class="row" style="gap:8px"><input id="lim-visitor" type="number" min="0" step="1" class=${savedClass(st, 'visitor')}
            .value=${d?.questions_per_visitor ? String(d.questions_per_visitor) : ''} ?disabled=${!isSeeded(st, 'visitor')}
            @input=${saveVisitor.input} @blur=${saveVisitor.blur}><span class="hint lunit">${t('console.limits.visitor.field.unit')}</span></span></label>
          <p class="hint bad" id="lim-visitor-error">${noteView(st.notes.visitor)}</p></div></section>
      <section class="card">${head('console-limits-when-reached', t('console.limits.at-limit.heading'), t('console.limits.at-limit.hint'))}
        <div class="lchoice">${option('lim-opt-backup', '', !!d?.backup_when_spent, !d || !d.backup_available,
          t('console.limits.at-limit.backup.title'), t('console.limits.at-limit.backup.hint'), backupWhy(d), 'console-limits-why', true)}
        ${option('lim-opt-curated', 'amber', !!d && !d.backup_when_spent, !d, t('console.limits.at-limit.curated.title'),
          t('console.limits.at-limit.curated.hint'), t('console.limits.at-limit.curated.why'), 'console-limits-why-2', false)}</div>
        <p class="hint bad" id="lim-backup-error">${noteView(st.notes.backup)}</p></section>
      <p class="lfoot">${t('console.limits.footer')}</p></div>`;
  },
};
