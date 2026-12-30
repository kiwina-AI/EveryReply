// Chats: conversation list, transcript, details and retention.
// The list is read through loadScreen('chats') and polled every 10000 ms while
// this screen is open and the tab is visible.
import { html, nothing } from '../lib/lit.js';
import { t, tn } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { state, update, currentSite } from '../lib/store.js';
import { loadScreen, slot, noteView } from '../lib/screen.js';
import { autosave, seed, isSeeded, savedClass } from '../lib/autosave.js';
import { forSite } from '../lib/site.js';
import { patchSite } from '../lib/sites.js';
import { stamp } from './chats-util.js';
import { thread, details } from './chats-thread.js';
import { curateDialog } from './chats-dialog.js';

const read = (scope) => scope.api('/conversations');
let timer = 0;

export function reload() { return loadScreen('chats', read, { quiet: true }); }

function poll() {
  clearTimeout(timer);
  const scope = forSite();
  timer = setTimeout(() => {
    if (state.screen !== 'chats' || !scope.live()) return;
    if (document.visibilityState === 'visible') reload();
    poll();
  }, 10000);
}

const RETENTION = [['0', 'none'], ['7', '7'], ['30', '30'], ['90', '90'], ['365', '365'], ['forever', 'forever']];
const retSave = autosave('chats', 'retention', async (scope, value) => {
  const r = await scope.api('/retention', { method: 'POST', body: { retention_days: value === 'forever' ? null : Number(value) } });
  patchSite(scope, { retention_days: r.retention_days });
  scope.paint((s) => {
    slot(s, 'chats').notes.retmsg = { text: r.purged ? tn('console.chats.retention.saved-purged', r.purged) : t('console.chats.retention.saved'), tone: 'ok' };
  });
  setTimeout(() => scope.paint((s) => { slot(s, 'chats').notes.retmsg = null; }), 4000);
  return value;
});

function visible(st) {
  const q = (st.query || '').trim().toLowerCase();
  return (st.data?.sessions || []).filter((c) => (!st.unansweredOnly || c.unanswered > 0)
    && (!q || c.messages.some((m) => `${m.question} ${m.answer}`.toLowerCase().includes(q))));
}

function row(c, open) {
  return html`<button type="button" class="conv" data-cid=${c.id} aria-current=${open ? 'true' : nothing}
    @click=${() => update((s) => { slot(s, 'chats').open = c.id; })}>
    <span class="cmain"><span class="copener" dir="auto">${c.opener || t('console.chats.thread.title.none')}</span>
      <span class="cmeta">${tn('console.chats.list.item.questions', c.turns)}${c.curated ? html` · ${t('console.chats.list.item.curated', { count: c.curated })}` : nothing}${
        c.unanswered ? html` · <span class="cunans">${t('console.chats.list.item.unanswered', { count: c.unanswered })}</span>` : nothing}</span></span>
    <span class="cwhen">${stamp(c.started_at)}</span></button>`;
}

function list(st) {
  const all = st.data?.sessions || [];
  const rows = visible(st);
  const turns = all.reduce((n, c) => n + c.turns, 0);
  const summary = !st.data ? t('console.chats.list.loading') : all.length
    ? `${tn('console.chats.summary.chats', all.length)} ${tn('console.chats.summary.questions', turns)}` : t('console.chats.summary.empty');
  return html`<section class="card cpanel" aria-label=${t('console.chats.list.aria-label')}>
    <div class="csearchrow"><label class="csearch">${icon('console-chats-search')}<input id="convq" type="search" placeholder=${t('console.chats.search.placeholder')}
      .value=${st.query || ''} @input=${(e) => update((s) => { slot(s, 'chats').query = e.target.value; })}></label>
      <button type="button" class="ciconbtn" id="convrefresh" aria-label=${t('console.chats.refresh.label')} title=${t('console.chats.refresh.label')} @click=${reload}>${icon('console-chats-refresh')}</button></div>
    <div class="cfilterrow"><p class="hint" id="convmsg">${st.error ? html`<span class="bad">${st.error}</span>` : summary}</p>
      <button type="button" class="cfilter" id="convfilter" ?hidden=${!all.length} aria-pressed=${st.unansweredOnly ? 'true' : 'false'}
        @click=${() => update((s) => { const x = slot(s, 'chats'); x.unansweredOnly = !x.unansweredOnly; })}>${icon('console-chats-unanswered-filter')}${t('console.chats.filter.unanswered')}</button></div>
    <div class="convlist" id="convlist">${rows.map((c) => row(c, c.id === openId(st, rows)))}${all.length && !rows.length
      ? html`<p class="hint" style="margin:4px 0">${st.query ? t('console.chats.list.no-match', { query: st.query }) : t('console.chats.list.all-answered')}</p>` : nothing}</div>
  </section>`;
}

function openId(st, rows) { return rows.some((c) => c.id === st.open) ? st.open : rows[0]?.id; }

export default {
  detail: true,
  plain: true,
  load(s) {
    if (!currentSite(s)) return;
    loadScreen('chats', read);
    update((x) => { const site = currentSite(x); if (site) seed(x, 'chats', 'retention', site.retention_days === null ? 'forever' : String(site.retention_days)); });
    poll();
  },
  view(s) {
    const st = slot(s, 'chats');
    const rows = visible(st);
    const conv = rows.find((c) => c.id === openId(st, rows));
    const empty = st.data && !(st.data.sessions || []).length;
    const ret = st.saved?.retention ?? '';
    return html`<div class="chatgrid">${list(st)}${empty ? nothing : html`${thread(s, conv)}${details(s, conv)}`}</div>
      <section class="card retcard" aria-label=${t('console.chats.retention.aria-label')}><h2>${t('console.chats.retention.heading')}</h2>
        <p class="hint">${t('console.chats.retention.hint')}</p>
        <div class="retrow"><select id="retention" class=${savedClass(st, 'retention')} ?disabled=${!isSeeded(st, 'retention')} @change=${retSave.change}>
          ${RETENTION.map(([v, k]) => html`<option value=${v} ?selected=${v === ret}>${t('console.chats.retention.option.' + k)}</option>`)}</select>
          <p class="hint" id="retmsg">${noteView(st.notes.retention || st.notes.retmsg)}</p></div></section>`;
  },
  dialogs(s) { return curateDialog(s); },
};
