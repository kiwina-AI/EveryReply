// AI provider status cards (derived from state.llm) and the rates card.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { settingName } from '../lib/setting-name.js';
import { keyMissing } from '../lib/llm.js';
import { primaryFailing } from '../lib/llm-health.js';
import { noteView } from '../lib/screen.js';

const listOf = (names) => names.map(settingName).join(', ');

function primaryCard(l) {
  const p = l.primary || {};
  const missing = p.missing || [];
  let state = ['', 'answering'];
  let hint = '';
  if (keyMissing(p)) { state = ['bad', 'no-key']; hint = t('console.provider.primary.error.no-key'); } else if (missing.length) {
    state = ['bad', 'not-answering']; hint = t('console.provider.primary.error.missing', { settings: listOf(missing) });
  } else if (primaryFailing(l)) {
    state = ['warn', 'unavailable']; hint = t('console.provider.failure.primary.' + primaryFailing(l));
  }
  const model = p.model && p.model !== '(provider default)' ? p.model : '';
  return { cls: state[0], border: state[0] === 'bad' ? 'var(--bad)' : state[0] === 'warn' ? 'var(--warn-line)' : '',
    kicker: t('console.ai-provider.primary.kicker'), name: p.provider_set && p.provider ? p.provider : t('console.provider.primary.name.not-configured'), model,
    state: t('console.provider.primary.state.' + state[1]), hint, hintCls: 'bad' };
}

function backupCard(l) {
  const dead = keyMissing(l.primary || {});
  const base = { kicker: t('console.ai-provider.backup.kicker'), model: '', hintCls: '' };
  if (!l.fallback && l.fallback_incomplete) {
    return { ...base, cls: 'warn', border: 'var(--warn-line)', name: '', state: t('console.provider.backup.name.partial'),
      hint: t(dead ? 'console.provider.backup.help.incomplete.dead' : 'console.provider.backup.help.incomplete', { settings: listOf(l.fallback_incomplete.missing || []) }) };
  }
  if (!l.fallback) {
    return { ...base, cls: 'warn', border: dead ? 'var(--bad)' : 'var(--warn-line)', name: t('console.provider.backup.name.none'),
      state: t('console.provider.backup.state.not-configured'), hint: t(dead ? 'console.provider.backup.help.none.dead' : 'console.provider.backup.help.none') };
  }
  // The backup's last failure counts until the backup answers again.
  const answeredSince = l.last_answer_role === 'backup' && String(l.last_answer_at ?? '') > String(l.last_failure_at ?? '');
  const failing = answeredSince ? null : l.last_backup_failure_kind;
  return { ...base, cls: failing ? 'bad' : '', border: failing ? 'var(--bad)' : '', name: l.fallback.provider, model: l.fallback.model || '',
    state: t(failing ? 'console.provider.backup.state.not-answering' : l.last_answer_role === 'backup' ? 'console.provider.backup.state.answering' : 'console.provider.backup.state.ready'),
    hint: failing ? t('console.provider.failure.backup.' + failing) : '' };
}

const card = (id, c) => html`<section class="card pcard" id=${id} style=${c.border ? `border-color:${c.border}` : ''}><span class="kicker">${c.kicker}</span>
  ${c.name ? html`<div class="pname">${c.name}</div>` : nothing}${c.model ? html`<div class="mono dim">${c.model}</div>` : nothing}
  <div class="pstate ${c.cls}">${c.state}</div>${c.hint ? html`<p class="hint ${c.hintCls}">${c.hint}</p>` : nothing}</section>`;

export function statusCards(s) {
  if (!s.llm) return nothing;
  return html`<div class="ovgrid pair">${card('pv-pcard', primaryCard(s.llm))}${card('pv-bcard', backupCard(s.llm))}</div>`;
}

function rateRow(r) {
  const price = (n) => (n == null ? t('console.provider.prices.cell.empty') : t('console.provider.prices.cell.price', { amount: n, currency: r.currency }));
  return html`<tr><td class="prole" data-l=${t('console.provider.prices.column.role')}>${r.role}</td>
    <td class="pprov" data-l=${t('console.provider.prices.column.provider')}>${r.provider}</td>
    <td class="pmodel mono" data-l=${t('console.provider.prices.column.model')}>${r.model}</td>
    ${r.found ? html`<td class="num" data-l=${t('console.provider.prices.column.input')}>${price(r.in)}</td><td class="num" data-l=${t('console.provider.prices.column.output')}>${price(r.out)}</td>`
      : html`<td colspan="2" data-l=${t('console.provider.prices.column.price')}>${r.reason}</td>`}</tr>`;
}

export function ratesCard(st, pricing, seeded, priceEvent, savePrice) {
  const rows = st.rates?.rows;
  const p = pricing || {};
  const cur = p.currency || 'USD';
  return html`<section class="card ratecard"><h2>${t('console.ai-provider.rates.heading')}</h2><p class="hint">${t('console.ai-provider.rates.hint')}</p>
    <table id="pricetable-wrap"><thead><tr><th></th><th>${t('console.ai-provider.rates.table.provider')}</th><th>${t('console.ai-provider.rates.table.model')}</th>
      <th>${t('console.ai-provider.rates.table.input')}</th><th>${t('console.ai-provider.rates.table.output')}</th></tr></thead>
      <tbody id="pricetable">${!rows ? html`<tr><td class="empty dim" colspan="5">${t('console.provider.prices.loading')}</td></tr>`
        : rows.length ? rows.map(rateRow) : html`<tr><td class="empty dim" colspan="5">${t('console.provider.prices.none')}</td></tr>`}</tbody></table>
    <p class="hint" id="price-pubmsg"></p>
    <span class="flabel">${t('console.ai-provider.rates.custom.heading')}</span><p class="hint ratehint">${t('console.ai-provider.rates.custom.hint')}</p>
    <div class="row" id="pricerow">
      <label class="hint" for="price-in">${t('console.ai-provider.rates.custom.input.label')}</label>
      <input id="price-in" type="number" step="0.01" min="0" .value=${p.in == null ? '' : String(p.in)} ?disabled=${!seeded} @input=${() => savePrice.input(priceEvent())} @blur=${savePrice.blur}>
      <label class="hint" for="price-out">${t('console.ai-provider.rates.custom.output.label')}</label>
      <input id="price-out" type="number" step="0.01" min="0" .value=${p.out == null ? '' : String(p.out)} ?disabled=${!seeded} @input=${() => savePrice.input(priceEvent())} @blur=${savePrice.blur}>
      <label class="hint" for="price-cur">${t('console.ai-provider.rates.custom.currency.label')}</label>
      <select id="price-cur" ?disabled=${!seeded} @change=${() => savePrice.change(priceEvent())}>${['usd', 'gbp', 'eur'].map((c) => html`<option value=${c.toUpperCase()}
        ?selected=${cur === c.toUpperCase()}>${t('console.ai-provider.rates.custom.currency.option-' + c)}</option>`)}</select>
      <span class="hint" id="price-msg">${noteView(st.notes.price || st.notes.priceok)}</span></div></section>`;
}
