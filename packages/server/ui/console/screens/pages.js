// Website pages: the page limit with its live cost line, the
// page table, and the rules for pages to ignore. Titles still being read are
// re-polled every 8000 ms while this screen is open.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { state, update, currentSite } from '../lib/store.js';
import { loadScreen, slot, noteView } from '../lib/screen.js';
import { autosave, seed, isSeeded, savedClass } from '../lib/autosave.js';
import { patchSite } from '../lib/sites.js';
import { pageTable } from './pages-rows.js';
import { excludesCard } from './pages-excludes.js';

let timer = 0;

export function read(scope) {
  return scope.api('/pages').then((d) => {
    scope.paint((s) => seed(s, 'pages', 'limit', String(d.limit)));
    if (d.untitled) {
      clearTimeout(timer);
      timer = setTimeout(() => { if (state.screen === 'pages' && scope.live()) loadScreen('pages', read, { quiet: true }); }, 8000);
    }
    return d;
  });
}
const reload = () => loadScreen('pages', read, { quiet: true });

const cost = (n) => 22 * n + 3900;

function costLine(now, typed) {
  const next = parseInt(typed, 10);
  if (!Number.isFinite(next) || next < 1 || next === now) return null;
  const pct = Math.round(Math.abs(cost(next) - cost(now)) / cost(now) * 100);
  if (!pct) return { text: t('console.pages.limit.cost.negligible', { now, next }), tone: '' };
  return next < now ? { text: t('console.pages.limit.cost.less', { now, next, percent: pct }), tone: 'ok' }
    : { text: t('console.pages.limit.cost.more', { now, next, percent: pct }), tone: 'bad' };
}

const limitSave = autosave('pages', 'limit', async (scope, value) => {
  scope.paint((s) => { slot(s, 'pages').notes.limit = { text: t('console.pages.limit.saving'), tone: '' }; });
  const r = await scope.api('/page-limit', { method: 'POST', body: { limit: value === 'default' ? null : value } });
  patchSite(scope, { search_limit: r.is_default ? null : r.limit });
  scope.paint((s) => { const st = slot(s, 'pages'); st.draft.limit = undefined; st.notes.limitok = { text: t('console.pages.limit.saved'), tone: '' }; });
  loadScreen('pages', read, { quiet: true });
  return String(r.limit);
});

function limitRow(s, st) {
  const d = st.data;
  const typed = st.draft.limit ?? st.saved?.limit ?? '';
  const line = d ? costLine(d.limit, typed) : null;
  const n = st.notes.limit || st.notes.limitok;
  return html`<div class="wplimit"><label class="hint" for="pagelimit">${t('console.website-pages.limit.label')}</label>
      <input id="pagelimit" type="number" min="1" step="50" max=${d?.max_limit ?? nothing} class=${savedClass(st, 'limit')}
        ?disabled=${!isSeeded(st, 'limit')} .value=${typed}
        @input=${(e) => { limitSave.input(e); update((x) => { const y = slot(x, 'pages'); y.draft.limit = e.target.value; y.notes.limitok = null; }); }}
        @blur=${limitSave.blur}>
      <span class="hint">${t('console.website-pages.limit.unit')}</span>
      <button type="button" class="ghost" id="pagelimitreset" ?hidden=${!d || d.is_default}
        @click=${() => { limitSave.change({ target: { value: 'default' } }); }}>${t('console.website-pages.limit.reset-button')}</button>
      <span class="hint" id="pagelimitmsg">${noteView(n)}</span></div>
    ${line ? html`<p class="hint ${line.tone}" id="pagelimitcost">${line.text}</p>` : nothing}`;
}

function summary(d) {
  if (!d) return t('console.common.loading');
  if (!d.available) return t('console.pages.summary.empty');
  const p = { available: d.available, searched: d.searchable, ignored: d.ignored, beyond: d.beyond };
  return t(d.beyond ? 'console.pages.summary.beyond' : 'console.pages.summary', p);
}

export default {
  detail: true,
  plain: true,
  load(s) {
    const site = currentSite(s);
    if (!site) return;
    update((x) => seed(x, 'pages', 'excludes', (site.excludes || []).join('\n')));
    loadScreen('pages', read);
  },
  view(s) {
    const st = slot(s, 'pages');
    const d = st.data;
    return html`<section class="card wpcard"><h2 style="margin-top:0">${t('console.website-pages.heading')}</h2>
      <p class="hint" id="pagesnote">${summary(d)}</p>
      ${d?.beyond ? html`<div id="pagescap" class="wpalert"><span class="wpalert-i">${t('console.website-pages.cap-alert.icon')}</span>
        <div><b>${t('console.website-pages.cap-alert.title')}</b><span id="pagescapmsg">${t('console.pages.cap.notice', { count: d.beyond })}</span></div></div>` : nothing}
      ${limitRow(s, st)}${pageTable(s, st, reload)}</section>
      ${excludesCard(s, st)}`;
  },
};
