// Website pages: the table of pages with its filter, pager and row menus.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { update } from '../lib/store.js';
import { slot } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { rowMenu } from '../shell/row-menu.js';
import { icon } from '../lib/icons.js';
import { ignoreEdit } from '../lib/ignore-rules.js';

export const PER_PAGE = 25;
const STATES = [['all', 'all'], ['searched', 'searched'], ['ignored', 'ignored'], ['beyond', 'beyond']];

/** The path shown for a page address. */
export function pathOf(url) {
  try { const u = new URL(url); return decodeURIComponent(u.pathname) + u.search; } catch (err) { return url; }
}

export function stateOf(p) { return p.ignored_by ? 'ignored' : p.beyond_limit ? 'beyond' : 'searched'; }

function matches(p, filter, q) {
  if (filter !== 'all' && stateOf(p) !== filter) return false;
  return !q || `${p.title} ${p.url}`.toLowerCase().includes(q);
}

function toggleIgnore(p) {
  const scope = forSite();
  scope.paint((s) => {
    const st = slot(s, 'pages');
    const lines = (st.draft.excludes ?? st.saved?.excludes ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
    const edit = ignoreEdit(st.data?.pages ?? [], p, lines, pathOf(p.url));
    if (edit.lines !== lines) st.draft.excludes = edit.lines.join('\n');
    st.notes.exmsg = { text: t(edit.note.key, edit.note.params), tone: edit.note.tone };
  });
}

function row(s, p, last) {
  const st = stateOf(p);
  const badge = { searched: 'console.pages.row.badge.searched', ignored: 'console.pages.row.badge.ignored', beyond: 'console.pages.row.badge.over' }[st];
  const cls = { searched: 'searched', ignored: 'ignored', beyond: 'over' }[st];
  const items = [
    { label: t('console.pages.row.menu.open'), act: () => window.open(p.url, '_blank', 'noopener') },
    { label: t('console.pages.row.menu.copy'), act: () => navigator.clipboard?.writeText(p.url).catch(() => null) },
    { label: t(p.ignored_by ? 'console.pages.row.menu.stop-ignoring' : 'console.pages.row.menu.ignore'), act: () => toggleIgnore(p) },
  ];
  return html`<div class="wprow" data-row=${p.url}>
    <div class="wpt" dir="auto">${p.title || pathOf(p.url)}</div>
    <div class="wpu" dir="auto">${pathOf(p.url)}${p.ignored_by ? html` <span class="wpby">${t('console.pages.row.ignored-by', { rule: p.ignored_by })}</span>` : nothing}</div>
    <span class="wpbadge ${cls}" title=${p.ignored_by ? t('console.pages.row.badge.ignored.title', { rule: p.ignored_by }) : nothing}>${t(badge)}</span>
    ${rowMenu(s, 'page:' + p.url, t('console.pages.row.menu.aria-label'), items, { up: last })}</div>`;
}

export function pageTable(s, st, retry) {
  const d = st.data;
  const filter = st.filter || 'all';
  const q = (st.query || '').trim().toLowerCase();
  const all = d?.pages || [];
  const counts = { all: all.length, searched: 0, ignored: 0, beyond: 0 };
  for (const p of all) counts[stateOf(p)] += 1;
  const rows = all.filter((p) => matches(p, filter, q));
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  const at = Math.min(st.page || 0, pages - 1);
  const shown = rows.slice(at * PER_PAGE, at * PER_PAGE + PER_PAGE);
  const set = (fn) => update((x) => fn(slot(x, 'pages')));
  const countText = rows.length <= PER_PAGE ? t('console.pages.count.all', { count: rows.length, total: rows.length })
    : t(q || filter !== 'all' ? 'console.pages.count.range.matching' : 'console.pages.count.range', { from: at * PER_PAGE + 1, to: at * PER_PAGE + shown.length, count: rows.length });
  const empty = all.length ? (q ? t('console.pages.list.no-match') : t('console.pages.filter.empty.' + filter)) : t('console.pages.filter.empty.all');
  return html`<div class="wptools"><div class="seg" id="pagestate">${STATES.map(([k, key]) => html`<button type="button" data-state=${k}
      aria-pressed=${filter === k ? 'true' : 'false'} ?disabled=${k !== 'all' && !counts[k]} @click=${() => set((x) => { x.filter = k; x.page = 0; })}>${t('console.website-pages.filter.' + key)}</button>`)}</div>
    <label class="wpsearch">${icon('console-pages-search')}<input id="pagefilter" placeholder=${t('console.website-pages.search.placeholder')} .value=${st.query || ''}
      @input=${(e) => set((x) => { x.query = e.target.value; x.page = 0; })}></label></div>
    ${d?.untitled ? html`<p class="hint" id="pagesreading">${d.untitled === 1 ? t('console.pages.reading-titles.one') : t('console.pages.reading-titles.other', { count: d.untitled })}</p>` : nothing}
    <div class="wptable"><div class="wphead"><span>${t('console.website-pages.table.title')}</span><span>${t('console.website-pages.table.address')}</span>
      <span>${t('console.website-pages.table.status')}</span><span></span></div>
      <div id="pagelist">${st.error && !d ? html`<div class="wpempty">${t('console.pages.list.load-error')}<br><span class="hint">${st.error}</span><br>
        <button type="button" class="ghost" id="pageretry" style="margin-top:10px" @click=${retry}>${t('console.pages.list.retry-button')}</button></div>`
        : shown.length ? shown.map((p, i) => row(s, p, i === shown.length - 1 && shown.length > 3)) : d ? html`<div class="wpempty">${empty}</div>` : nothing}</div>
      <div class="wpfoot"><span class="hint" id="pagecount">${d ? countText : nothing}</span>
        <button type="button" class="pager" id="pageprev" aria-label=${t('console.website-pages.pager.previous.aria-label')} ?disabled=${at === 0}
          @click=${() => set((x) => { x.page = at - 1; })}>${t('console.website-pages.pager.previous.glyph')}</button>
        <button type="button" class="pager" id="pagenext" aria-label=${t('console.website-pages.pager.next.aria-label')} ?disabled=${at >= pages - 1}
          @click=${() => set((x) => { x.page = at + 1; })}>${t('console.website-pages.pager.next.glyph')}</button></div></div>`;
}

