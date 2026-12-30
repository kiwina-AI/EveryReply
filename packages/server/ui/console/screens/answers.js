// Curated answers: the list, the editor panel, AI drafting and
// the link dialog. Every request goes through the site scope taken when the
// work starts; results paint only for the site still open.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { update, currentSite } from '../lib/store.js';
import { loadScreen, slot } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { listView } from './answers-list.js';
import { panelView } from './answers-editor.js';
import { focusQuietly } from '../lib/focus.js';
import { linkDialog } from './answers-link.js';

const read = (scope) => scope.api('/overrides');
const reload = () => loadScreen('answers', read, { quiet: true });
const set = (fn) => update((s) => fn(slot(s, 'answers')));
let sessions = 0;
const fine = () => matchMedia('(hover:hover) and (pointer:fine)').matches;
const phone = () => matchMedia('(max-width:600px)').matches;


function edit(o, prefill = '', { focus = true } = {}) {
  sessions += 1;
  set((x) => { x.editing = o ? { id: o.id, q: o.question, md: o.answer, inMenu: !!o.in_menu, key: sessions }
    : { id: null, q: prefill, md: '', inMenu: false, key: sessions }; });
  if (focus && fine()) requestAnimationFrame(() => focusQuietly(document.getElementById('oq')));
}

function close() { set((x) => { x.editing = null; }) }

async function chip(o, on) {
  const scope = forSite();
  try { await scope.api(`/overrides/${encodeURIComponent(o.id)}/menu`, { method: 'PATCH', body: { in_menu: on } }); }
  catch (err) { scope.paint((s) => { slot(s, 'answers').listError = err.message; }); return; }
  scope.paint((s) => { slot(s, 'answers').listError = ''; });
  reload();
}

async function remove(o) {
  if (!o) return;
  if (!confirm(t('console.curated-answers.delete.confirm', { question: o.question || t('console.answers.editor.delete.fallback-name') }))) return;
  const scope = forSite();
  scope.paint((s) => { const e = slot(s, 'answers').editing; if (e && e.id === o.id) e.msg = { text: t('console.answers.editor.deleting'), tone: '' }; });
  try { await scope.api(`/overrides/${encodeURIComponent(o.id)}`, { method: 'DELETE' }); }
  catch (err) { scope.paint((s) => { slot(s, 'answers').listError = err.message; }); return; }
  scope.paint((s) => { const st = slot(s, 'answers'); if (st.editing?.id === o.id) st.editing = null; });
  reload();
}

async function save(s) {
  const st = slot(s, 'answers');
  const ed = { ...st.editing };
  const scope = forSite();
  const msg = (text, tone = '') => scope.paint((x) => { const e = slot(x, 'answers').editing; if (e && e.key === ed.key) Object.assign(e, { msg: text ? { text, tone } : null, busy: tone === '' && !!text }); });
  if (!ed.q.trim() || !ed.md.trim()) { msg(t('console.answers.editor.error.both-needed'), 'bad'); return; }
  msg(t('console.answers.editor.saving'));
  try {
    const body = { question: ed.q.trim(), answer: ed.md };
    const row = ed.id ? await scope.api(`/overrides/${encodeURIComponent(ed.id)}`, { method: 'PATCH', body })
      : await scope.api('/overrides', { method: 'POST', body });
    // From here the editor holds a stored answer: a retry after a later step fails edits it, never adds another.
    if (!ed.id) {
      ed.id = row.id;
      scope.paint((x) => { const e = slot(x, 'answers').editing; if (e && e.key === ed.key) e.id = row.id; });
    }
    const path = `/overrides/${encodeURIComponent(row.id)}`;
    if (!!row.in_menu !== ed.inMenu) await scope.api(path + '/menu', { method: 'PATCH', body: { in_menu: ed.inMenu } });
    if (ed.staged) { const fd = new FormData(); fd.append('file', ed.staged); await scope.api(path + '/attachment', { method: 'POST', body: fd }); }
    else if (ed.remove) await scope.api(path + '/attachment', { method: 'DELETE' });
    scope.paint((x) => { const e = slot(x, 'answers'); if (e.editing?.key === ed.key) e.editing = null; });
      reload();
  } catch (err) { if (err.name !== 'AbortError') msg(err.message, 'bad'); }
}

async function suggest() {
  const scope = forSite();
  scope.paint((s) => { Object.assign(slot(s, 'answers'), { drafting: true, suggest: null }); });
  let result;
  try {
    const r = await scope.api('/suggest', { method: 'POST' });
    if (r.error) result = { text: r.error, tone: 'bad' };
    else if (r.code === 'site_not_indexed') result = { text: t('console.answers.suggest.not-indexed'), tone: 'warn' };
    else if (r.code === 'site_unreachable') result = { text: t('console.answers.suggest.unreachable'), tone: 'bad' };
    else if (!r.added) result = { text: t('console.answers.suggest.none-new'), tone: '' };
    else result = { text: t('console.answers.suggest.added'), tone: 'ok' };
  } catch (err) { result = { text: err.message, tone: 'bad' }; }
  scope.paint((s) => { Object.assign(slot(s, 'answers'), { drafting: false, suggest: result }); });
  reload();
}

export default {
  detail: true,
  // On a phone the editor covers the screen; the page behind it stops scrolling.
  locksPage(s) { return s.screen === 'answers' && !!s.screens?.answers?.editing && phone(); },
  plain: true,
  load(s, carried) {
    if (!currentSite(s)) return;
    loadScreen('answers', read);
    // Arriving with a question opens a new answer to it; the operator reads before typing, and nothing takes the focus.
    if (typeof carried?.question === 'string' && carried.question.trim()) edit(null, carried.question.trim(), { focus: false });
  },
  headExtra() {
    return html`<button type="button" class="ca-icon" id="ca-add-top" aria-label=${t('console.curated-answers.add-top-button.label')} @click=${() => edit(null)}>${icon('console-answers-add-top')}</button>`;
  },
  view(s) {
    const st = slot(s, 'answers');
    // A website with no curated answers is told what AI Generate draws up; the stored list decides.
    const none = Array.isArray(st.data?.overrides) && st.data.overrides.length === 0;
    const act = { edit, chip, remove };
    const pact = { save: () => save(s), close, remove, file: (o) => `/api/tenants/${encodeURIComponent(s.current)}/answer-files/${encodeURIComponent(o.id)}` };
    return html`<div class="ca"><div class="ca-main">
      <div class="ca-head"><div class="ca-actions"><button type="button" id="suggest" ?disabled=${!!st.drafting} @click=${suggest}>${icon('console-answers-ai-generate')}${t('console.curated-answers.generate-button')}</button>
        <button type="button" class="ca-icon" id="ca-add" aria-label=${t('console.curated-answers.add-button.label')} @click=${() => edit(null)}>${icon('console-answers-add')}</button></div></div>
      <p class="hint" id="suggestmsg" ?hidden=${!st.drafting && !st.suggest && !st.error && !none}>${st.drafting ? t('console.answers.suggest.progress')
        : st.error ? html`<span class="bad">${st.error}</span>` : st.suggest ? (st.suggest.tone ? html`<span class=${st.suggest.tone}>${st.suggest.text}</span>` : st.suggest.text)
        : none ? t('console.curated-answers.generate.empty-hint') : nothing}</p>
      <div class="prog" id="suggestprog" role="progressbar" aria-label=${t('console.curated-answers.generate.progress.aria-label')} ?hidden=${!st.drafting}><i></i></div>
      ${st.data ? listView(s, st, act) : st.error ? nothing : html`<p class="hint" id="ca-loading">${t('console.common.loading')}</p>`}
    </div>${panelView(s, st, pact)}</div>`;
  },
  dialogs(s) { return linkDialog(slot(s, 'answers')); },
};
