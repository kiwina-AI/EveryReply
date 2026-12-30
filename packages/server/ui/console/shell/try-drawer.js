// The "Try the assistant" drawer. A question asked here is a
// preview: it is never recorded in Chats. Turns live in state, per site.
import { html, nothing, unsafeHTML } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { state, update } from '../lib/store.js';
import { forSite } from '../lib/site.js';
import { renderAnswerHtml } from '../lib/answer.js';
import { focusQuietly } from '../lib/focus.js';
import { askedQuestion } from '../../../core/src/question-max.js';
import { modal } from './dialog.js';

const fine = () => matchMedia('(hover:hover) and (pointer:fine)').matches;

// The thread shows its newest turn: the body scrolls to its end once the turn is drawn.
const toLatest = () => requestAnimationFrame(() => {
  const body = document.querySelector('#trydlg .dbody');
  if (body) body.scrollTop = body.scrollHeight;
});

function metaLine(r, secs) {
  let where = t('console.try.meta.no-page');
  if (r.trace?.override_hit) where = t('console.try.meta.curated');
  else if (r.sources?.length) where = t('console.try.meta.read-from-site');
  else if (r.trace && r.trace.found === false) where = t('console.try.meta.not-found');
  return t('console.try.meta.full', { where, seconds: secs });
}

async function ask(e) {
  e?.preventDefault?.();
  const input = document.getElementById('q');
  const question = askedQuestion(input.value);
  if (!question) return;
  input.value = '';
  const scope = forSite();
  const started = Date.now();
  const history = (state.ui.tryTurns || []).filter((x) => x.sig).slice(-6)
    .map((x) => ({ question: x.q, answer: x.raw, sources: x.sources || [], sig: x.sig }));
  const turn = { q: question, a: null };
  scope.paint((s) => { (s.ui.tryTurns ||= []).push(turn); });
  toLatest();
  try {
    const r = await scope.api('/ask', { method: 'POST', body: { question, preview: true, history } });
    const secs = ((r.elapsed_ms ?? Date.now() - started) / 1000).toFixed(1);
    scope.paint(() => Object.assign(turn, { a: r.answer ?? r.error ?? '', raw: r.answer, sig: r.sig, sources: r.sources, meta: metaLine(r, secs), error: !r.answer }));
  } catch (err) {
    scope.paint(() => Object.assign(turn, { a: err.message, error: true, meta: '' }));
  }
  toLatest();
  focusQuietly(document.getElementById('q'));
}

export function tryDrawer(s) {
  const turns = s.ui.tryTurns || [];
  return html`<dialog id="trydlg" class="drawer" ${modal(!!s.ui.tryOpen, (el) => { if (fine()) focusQuietly(el.querySelector('#q')); })}
    @close=${() => update((x) => { x.ui.tryOpen = false; })}
    @click=${(e) => { if (e.target.id === 'trydlg') update((x) => { x.ui.tryOpen = false; }); }}>
    <div class="dhead"><div><b id="trytitle">${t('console.try.dialog.title')}</b><span class="hint">${t('console.try.note')}</span></div>
      <button type="button" class="ghost dx" id="tryclose" aria-label=${t('console.try.close.aria-label')}
        @click=${() => update((x) => { x.ui.tryOpen = false; })}>${t('console.try.close.glyph')}</button></div>
    <div class="dbody"><div id="answer"><p class="hint" id="trycue">${t('console.try.dialog.cue')}</p>${turns.map((x) => html`<div class="turn">
      <div class="q" dir="auto">${x.q}</div>
      ${x.a === null ? html`<div class="a thinking" dir="auto">${t('console.try.thinking')}</div>`
        : html`<div class="a" dir="auto">${x.error ? x.a : unsafeHTML(renderAnswerHtml(x.a))}</div><div class="tmeta">${x.meta || nothing}</div>`}
    </div>`)}</div></div>
    <form class="dfoot" @submit=${ask}><input id="q" class="grow" placeholder=${t('console.try.input.placeholder')} autocomplete="off">
      <button type="submit" id="ask">${t('console.try.ask-button')}</button></form>
  </dialog>`;
}
