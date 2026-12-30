// The Curated answers list: filters, the column grid
// with its resize grips, rows, the pager (wide) or "Load more" (phone).
import { html, nothing } from '../lib/lit.js';
import { t, tn } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { update } from '../lib/store.js';
import { slot } from '../lib/screen.js';
import { rowMenu } from '../shell/row-menu.js';
import { plain } from './answers-md.js';
import { chipView } from './answers-chip.js';

export const PER_PAGE = 10;
const COLS_WIDE = 'minmax(0,1.3fr) minmax(0,1.9fr) 150px 70px 110px 36px';
const COLS_NARROW = 'minmax(0,1.2fr) minmax(0,1.6fr) 56px 36px';
const phone = () => matchMedia('(max-width:600px)').matches;
const set = (fn) => update((s) => fn(slot(s, 'answers')));

/** The rows after search, filter and sort. */
export function visible(st) {
  const all = st.data?.overrides || [];
  const q = (st.q || '').trim().toLowerCase();
  const f = st.chip || 'all';
  const rows = all.filter((o) => (!q || o.question.toLowerCase().includes(q))
    && (f === 'all' || (f === 'chip' && o.in_menu) || (f === 'nochip' && !o.in_menu) || (f === 'unused' && !o.hits)));
  const sort = st.sort || 'most';
  const by = sort === 'az' ? (a, b) => a.question.localeCompare(b.question) : sort === 'least' ? (a, b) => a.hits - b.hits : (a, b) => b.hits - a.hits;
  return rows.map((o, i) => [o, i]).sort((a, b) => by(a[0], b[0]) || a[1] - b[1]).map(([o]) => o);
}

function colsKey(compact) { return 'everyreply.ca.cols.' + (compact ? 'narrow' : 'wide'); }
function storedCols(compact) {
  try { const v = localStorage.getItem(colsKey(compact)); return v && /^[\d.px ]+$/.test(v) ? v : null; } catch (err) { return null; }
}

/** Moves the edge after column i by dx pixels, keeping each column at 48 px or more. */
function resize(e, i, dx) {
  const head = e.target.closest('.ca-head-row');
  if (!head) return;
  const cells = [...head.children].map((c) => c.offsetWidth);
  if (cells[i] + dx < 48 || cells[i + 1] - dx < 48) return;
  cells[i] += dx; cells[i + 1] -= dx;
  const tmpl = cells.map((w) => w + 'px').join(' ');
  head.closest('.ca-list').style.setProperty('--ca-cols', tmpl);
  try { localStorage.setItem(colsKey(head.closest('.ca-list').classList.contains('compact')), tmpl); } catch (err) { /* storage refused: width kept for this view */ }
}

function grip(i, labelKey) {
  const key = (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); resize(e, i, e.key === 'ArrowLeft' ? -16 : 16); } };
  const down = (e) => {
    const el = e.target; let x = e.clientX;
    el.setPointerCapture(e.pointerId); el.classList.add('dragging');
    const move = (m) => { resize({ target: el }, i, m.clientX - x); x = m.clientX; };
    const up = () => { el.classList.remove('dragging'); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  };
  return html`<i class="ca-grip" role="separator" tabindex="0" aria-orientation="vertical" aria-label=${t(labelKey)} @keydown=${key} @pointerdown=${down}></i>`;
}

function headRow(compact) {
  const cols = [['question', 'question'], ['answer-preview', 'answer-preview'], ['attachment', 'attachment'], ['views', 'views'], ['chat-chip', 'chat-chip']];
  return html`<div class="ca-row ca-head-row">${cols.map(([k], i) => (compact && (i === 2 || i === 4)) ? nothing
    : html`<div><span>${t('console.curated-answers.table.' + k)}</span>${grip(compact && i > 2 ? i - 1 : i, 'console.curated-answers.table.resize-' + k + '.aria-label')}</div>`)}<div></div></div>`;
}

function row(s, st, o, i, n, act) {
  const used = (st.data?.overrides || []).filter((x) => x.in_menu).length;
  const full = !o.in_menu && used >= s.menuSize;
  const open = () => act.edit(o);
  const items = [
    { label: t('console.curated-answers.row-menu.edit'), act: open },
    { label: t(o.in_menu ? 'console.curated-answers.row-menu.remove-chip' : 'console.curated-answers.row-menu.add-chip'), act: () => act.chip(o, !o.in_menu),
      disabled: full, title: full ? t('console.curated-answers.row-menu.chips-full.title', { max: s.menuSize }) : '' },
    { label: t('console.curated-answers.row-menu.delete'), act: () => act.remove(o), bad: true },
  ];
  const text = plain(o.answer);
  return html`<div class="ca-row ca-item ${st.editing?.id === o.id ? 'sel' : ''}" data-row=${o.id} role="button" tabindex="0"
    @click=${(e) => { if (!e.target.closest('.wpmenu')) open(); }} @keydown=${(e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); open(); } }}>
    <div class="ca-q"><span class="qt" dir="auto">${o.question}</span>${o.origin === 'suggested' ? html` <span class="hint">${t('console.curated-answers.row.suggested')}</span>` : nothing}</div>
    <div class="ca-a" dir="auto" title=${text}>${text}</div>
    <div class="ca-att-cell ${o.attachment ? '' : 'ca-blank'}">${o.attachment ? chipView(o.attachment, { mini: true }) : html`<span class="hint">${t('console.curated-answers.row.no-attachment')}</span>`}</div>
    <div class="ca-uses" title=${t('console.curated-answers.row.views.title')}><span class="wide">${o.hits}</span><span class="narrow">${t('console.curated-answers.row.views.narrow', { count: o.hits })}</span></div>
    <div class="ca-chipcell ${o.in_menu ? '' : 'ca-blank'}">${o.in_menu ? html`<span class="inmenu">${t('console.curated-answers.row.chat-chip')}</span>` : html`<span class="hint">${t('console.curated-answers.row.not-chat-chip')}</span>`}</div>
    ${rowMenu(s, 'ca:' + o.id, t('console.curated-answers.row-menu.aria-label'), items, { cls: 'ca-menu', up: i === n - 1 && n > 3, glyph: t('console.curated-answers.row-menu.glyph') })}
  </div>`;
}

function pager(st, pages) {
  if (pages < 2) return nothing;
  const page = Math.min(st.page || 1, pages);
  const go = (p) => set((x) => { x.page = p; });
  return html`<div class="ca-pager" id="ca-pager"><button type="button" class="ghost" data-pg="prev" aria-label=${t('console.curated-answers.pager.previous.aria-label')} ?disabled=${page <= 1} @click=${() => go(page - 1)}>${t('console.website-pages.pager.previous.glyph')}</button>
    ${Array.from({ length: pages }, (_, i) => html`<button type="button" class="ghost" data-pg=${i + 1} aria-current=${page === i + 1 ? 'true' : nothing} @click=${() => go(i + 1)}>${i + 1}</button>`)}
    <button type="button" class="ghost" data-pg="next" aria-label=${t('console.curated-answers.pager.next.aria-label')} ?disabled=${page >= pages} @click=${() => go(page + 1)}>${t('console.website-pages.pager.next.glyph')}</button></div>`;
}

export function listView(s, st, act) {
  const all = st.data?.overrides || [];
  const rows = visible(st);
  const compact = !!st.editing;
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  const page = Math.min(st.page || 1, pages);
  const shown = phone() ? rows.slice(0, (st.more || 1) * PER_PAGE) : rows.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const filtered = (st.q || '').trim() || (st.chip && st.chip !== 'all');
  const used = all.filter((o) => o.in_menu).length;
  const tab = (key, f, n) => html`<button type="button" role="tab" data-tab=${f} aria-selected=${(st.chip || 'all') === f ? 'true' : 'false'}
    @click=${() => set((x) => { x.chip = f; x.page = 1; x.more = 1; })}><span>${t('console.curated-answers.tab.' + key)}</span> <span class="ca-tabn">${t('console.curated-answers.tab.count', { count: n })}</span></button>`;
  const cols = storedCols(compact) || (compact ? COLS_NARROW : COLS_WIDE);
  return html`<div class="ca-filters">
      <label class="ca-search">${icon('console-answers-search')}<input id="ca-q" type="search" aria-label=${t('console.curated-answers.search.aria-label')}
        placeholder=${t('console.curated-answers.search.placeholder')} .value=${st.q || ''} @input=${(e) => set((x) => { x.q = e.target.value; x.page = 1; x.more = 1; })}></label>
      <select id="ca-chip" aria-label=${t('console.curated-answers.filter.aria-label')} @change=${(e) => set((x) => { x.chip = e.target.value; x.page = 1; x.more = 1; })}>
        ${[['all', 'all'], ['chip', 'chip'], ['nochip', 'nochip'], ['unused', 'unused']].map(([v, k]) => html`<option value=${v} ?selected=${(st.chip || 'all') === v}>${t('console.curated-answers.filter.' + k)}</option>`)}</select>
      <div class="ca-tabs" id="ca-tabs" role="tablist">${tab('all', 'all', all.length)}${tab('unused', 'unused', all.filter((o) => !o.hits).length)}${tab('chip', 'chip', used)}</div>
      <span class="ca-shown" id="ca-shown">${filtered ? t('console.curated-answers.shown.filtered', { count: rows.length }) : tn('console.curated-answers.shown', all.length)}</span>
      <span class="ca-sortbox">${icon('console-answers-sort')}<select id="ca-sort" aria-label=${t('console.curated-answers.sort.aria-label')} @change=${(e) => set((x) => { x.sort = e.target.value; x.page = 1; })}>
        ${['most', 'least', 'az'].map((v) => html`<option value=${v} ?selected=${(st.sort || 'most') === v}>${t('console.curated-answers.sort.' + v)}</option>`)}</select></span>
    </div>
    <div class="ca-list ${compact ? 'compact' : ''}" id="ca-list" style=${'--ca-cols:' + cols}>${headRow(compact)}<div id="overrides">${shown.length
      ? shown.map((o, i) => row(s, st, o, i, shown.length, act))
      : html`<div class="ca-empty">${t(all.length ? 'console.curated-answers.empty.no-match' : 'console.curated-answers.empty.none')}</div>`}</div></div>
    <p class="hint" id="menucount">${st.listError ? html`<span class="bad">${st.listError}</span>` : t('console.curated-answers.chip-count', { used, max: s.menuSize })}</p>
    ${pager(st, pages)}
    ${rows.length > shown.length && phone() ? html`<button type="button" class="ghost" id="ca-more" @click=${() => set((x) => { x.more = (x.more || 1) + 1; })}>${t('console.curated-answers.load-more')}</button>` : nothing}`;
}

