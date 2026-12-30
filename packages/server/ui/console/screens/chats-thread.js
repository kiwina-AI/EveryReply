// Chats transcript and details cards.
import { size } from '../lib/format.js';
import { html, nothing, unsafeHTML } from '../lib/lit.js';
import { t, tn } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { update } from '../lib/store.js';
import { slot } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { renderAnswerHtml, dirOf, safeHttpUrl } from '../lib/answer.js';
import { stamp, parts } from './chats-util.js';
import { reload } from './chats.js';

const TITLE_MAX = 80;

function sourceMeta(m) {
  const source = safeHttpUrl(m.sources[0]);
  if (source === null) return t('console.chats.thread.meta.no-source');
  const label = t('console.chats.thread.meta.source');
  const cut = label.lastIndexOf(' ');
  return html`${label.slice(0, cut + 1)}<a href=${source} target="_blank" rel="noopener noreferrer">${label.slice(cut + 1)}</a>`;
}

function answerMeta(m) {
  const bits = [];
  if (m.closed) bits.push(t('console.chats.thread.meta.closed'));
  else if (m.override_hit) bits.push(t('console.chats.thread.meta.curated'));
  else if (m.sources?.length) bits.push(sourceMeta(m));
  else bits.push(t('console.chats.thread.meta.no-source'));
  if (m.provider) bits.push(t('console.chats.thread.meta.provider', { provider: m.provider }));
  return html`${stamp(m.created_at)}${bits.map((b) => html` · ${b}`)}${m.degraded ? html` <span class="pill warn">${t('console.chats.thread.meta.degraded')}</span>` : nothing}${
    m.budget_backup ? html` <span class="pill hold">${t('console.chats.thread.meta.budget-backup')}</span>` : nothing}`;
}

function attachment(site, m) {
  if (!m.attachment) return nothing;
  const href = `/api/tenants/${encodeURIComponent(site)}/attachments/${encodeURIComponent(m.id)}`;
  return html`<div class="att">${m.attachment.inline ? html`<a class="attimg" href=${href} target="_blank" rel="noopener noreferrer"><img src=${href} alt=""></a>` : nothing}
    <a class="chip" href=${href} target="_blank" rel="noopener noreferrer" dir="auto">${m.attachment.name}</a>
    ${m.attachment.size ? html`<span class="sz">${size(m.attachment.size)}</span>` : nothing}</div>`;
}

function pair(site, m) {
  const answered = !!(m.answer || '').trim();
  return html`<div class="cmsg v"><div class="crow"><div class="cbub" dir=${dirOf(m.question)}>${m.question}</div><span class="cav">${icon('console-chats-user', { size: 18 })}</span></div>
      ${attachment(site, m)}<div class="cmeta">${t('console.chats.thread.visitor-meta', { when: stamp(m.created_at) })}</div></div>
    <div class="cmsg a"><div class="crow"><span class="cav bot">${icon('console-chats-spark', { size: 18 })}</span>${answered
      ? html`<div class="cbub" dir=${dirOf(m.answer)}>${unsafeHTML(renderAnswerHtml(m.answer))}</div>`
      : html`<div class="cbub dim">${m.closed ? t('console.chats.thread.closed-answer') : nothing}</div>`}</div>
      <div class="cmeta">${answerMeta(m)}</div></div>`;
}

export function thread(s, conv) {
  const title = conv ? (conv.opener || t('console.chats.transcript.title-default')) : t('console.chats.thread.title.none');
  const chars = Array.from(title);
  const cut = chars.length > TITLE_MAX ? chars.slice(0, TITLE_MAX).join('') + '…' : title;
  const sub = !conv ? t('console.chats.thread.sub.select') : conv.id.startsWith('solo:') ? t('console.chats.thread.sub.solo')
    : t('console.chats.thread.sub', { when: stamp(conv.started_at), questions: tn('console.chats.list.item.questions', conv.turns) });
  return html`<section class="card cthread" id="convthreadcard" aria-label=${t('console.chats.transcript.aria-label')}>
    <div class="cthead"><div class="cthtext"><h2 id="convtitle" dir="auto">${cut}</h2><p class="hint" id="convsub">${sub}</p></div>
      ${conv?.unanswered ? html`<span class="cpill" id="convpill">${t('console.chats.list.item.unanswered', { count: conv.unanswered })}</span>` : nothing}</div>
    <div class="ctbody" id="convbody">${conv ? conv.messages.map((m) => pair(s.current, m)) : nothing}</div></section>`;
}

async function remove(conv) {
  if (!confirm(t('console.chats.delete.confirm'))) return;
  const scope = forSite();
  try {
    await scope.api('/conversations/' + encodeURIComponent(conv.id), { method: 'DELETE' });
    reload();
  } catch (err) { scope.paint((s) => { slot(s, 'chats').error = err.message; }); }
}

export function details(s, conv) {
  const pages = new Set((conv?.messages || []).flatMap((m) => m.sources || [])).size;
  const providers = [...new Set((conv?.messages || []).map((m) => m.provider).filter(Boolean))];
  const when = conv ? parts(conv.started_at) : null;
  const unanswered = conv?.messages.find((m) => m.unanswered);
  const drow = (ico, label, value, alert = false) => html`<div class="drow">${icon('console-chats-' + ico, { size: 17 })}<span class="dk">${label}</span>
    <span class="dv ${alert ? 'alert' : ''}" dir="auto">${value}</span></div>`;
  return html`<section class="card cdetail" id="convdetailcard" aria-label=${t('console.chats.details.aria-label')}>
    <h3>${t('console.chats.details.heading')}</h3>
    <div class="drows" id="convdetails">${conv ? html`
      ${drow('calendar', t('console.chats.details.date.label'), t('console.chats.details.date.value', when))}
      ${drow('chat', t('console.chats.details.questions.label'), conv.turns)}
      ${drow('alert', t('console.chats.details.unanswered.label'), conv.unanswered, conv.unanswered > 0)}
      ${drow('globe', t('console.chats.details.source.label'), providers.length ? providers.join(', ') : t('console.chats.details.source.not-recorded'))}
      ${drow('page', t('console.chats.details.pages.label'), pages ? tn('console.chats.details.pages.value', pages) : t('console.chats.details.pages.none'))}` : nothing}</div>
    <div class="dacts"><h4>${t('console.chats.details.actions.heading')}</h4><div class="astack">
      <button type="button" id="convcurate" ?disabled=${!conv?.unanswered}
        @click=${() => update((x) => { slot(x, 'chats').curate = { open: true, q: unanswered?.question || '' }; })}>${t('console.chats.details.create-answer-button')}</button>
      <button type="button" class="ghost cdanger" id="convdelete" ?disabled=${!conv} @click=${() => remove(conv)}>${t('console.chats.details.delete-button')}</button></div></div>
  </section>`;
}
