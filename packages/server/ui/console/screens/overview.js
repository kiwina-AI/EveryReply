// Overview: first-run form without a site; tiles, attention list
// and site panel with one.
import { html, nothing } from '../lib/lit.js';
import { t, tn } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { currentSite } from '../lib/store.js';
import { loadScreen, slot } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { safeHttpUrl } from '../lib/answer.js';
import { when, money } from '../lib/format.js';
import { go } from '../shell/routing.js';
import { setEnabled } from '../shell/topbar.js';
import { addSiteView } from './overview-add.js';

const ATTN = { turnstile: 'turnstile', unanswered: 'unanswered', suggested: 'suggested', off: 'off', install: 'install',
  spent: 'spent', nokey: 'nokey', llmconfig: 'llmconfig', nobackup: 'nobackup', capped: 'capped', robots: 'robots' };
const TARGET = { turnstile: 'security', unanswered: 'answers', suggested: 'answers', install: 'install', spent: 'limits',
  nokey: 'provider', llmconfig: 'provider', nobackup: 'provider', capped: 'pages', robots: 'pages' };

// What an action hands to its screen: an unanswered row opens a new curated answer to its question.
const CARRY = { unanswered: (r) => ({ question: r.title }) };

export const read = (scope) => scope.api('/overview');

async function dismiss(key) {
  const scope = forSite();
  try { await scope.api('/attention', { method: 'POST', body: { key } }); } catch (err) { scope.paint((s) => { slot(s, 'site').error = err.message; }); }
  loadScreen('site', read, { quiet: true });
}

async function reread() {
  const scope = forSite();
  const set = (label) => scope.paint((s) => { slot(s, 'site').reread = label; });
  set(t('console.reread.in-progress'));
  try {
    const r = await scope.api('/reindex', { method: 'POST' });
    set(tn('console.reread.done', r.pages_indexed));
    loadScreen('site', read, { quiet: true });
  } catch (err) { set(t('console.reread.error', { error: err.message })); }
  setTimeout(() => set(''), 2200);
}

function tiles(d) {
  const sp = d?.spend;
  const pct = sp && sp.limit ? Math.round((sp.used / sp.limit) * 100) : 0;
  const over = sp && sp.limit && sp.used >= sp.limit;
  const empty = t('console.overview.metric.empty');
  const tile = (screen, label, ico, tint, value, extra, hint, cls = '') => html`<button type="button" class="tile ${cls}" @click=${() => go(screen)}>
    <span class="thead"><span class="tlabel">${label}</span><span class="tico ${tint}">${icon(ico)}</span></span>
    <span class="tval">${value}</span>${extra}<span class="hint" style="margin:0;font-size:11.5px">${hint}</span></button>`;
  return html`<div class="tiles">
    ${tile('chats', t('console.overview.tile.chats-week.label'), 'console-overview-tile-chats', '', d ? d.chats.week : empty, nothing, t('console.overview.tile.chats-week.hint'))}
    ${tile('chats', t('console.overview.tile.questions-answered.label'), 'console-overview-tile-answered', 'good',
      d && d.answered_pct !== null ? t('console.overview.metric.answered-pct', { pct: d.answered_pct }) : empty, nothing, t('console.overview.tile.questions-answered.hint'))}
    ${tile('limits', t(sp?.window === 'month' ? 'console.overview.spend.label.month' : 'console.overview.spend.label.day'), 'console-overview-tile-spent', 'warm',
      sp ? money(sp.used || 0, sp.currency) : empty,
      html`<span class="tbar ${over ? 'over' : ''}"><i style="width:${sp && sp.used > 0 ? Math.max(2, Math.min(100, pct)) : 0}%"></i></span>`,
      sp && sp.limit ? t(sp.window === 'month' ? 'console.overview.spend.of-limit.month' : 'console.overview.spend.of-limit.day', { pct, limit: money(sp.limit, sp.currency) })
        : t('console.overview.spend.no-limit'), over ? 'tilebad' : '')}
    ${tile('pages', t('console.overview.tile.pages-read.label'), 'console-overview-tile-pages', '',
      d ? html`${d.pages.read}${d.pages.total !== d.pages.read ? html`<small>${t('console.overview.metric.pages-total', { total: d.pages.total })}</small>` : nothing}` : empty,
      nothing, t('console.overview.tile.pages-read.hint'))}
  </div>`;
}

function attention(d) {
  const rows = (d?.attention || []);
  return html`<section class="card flush"><div class="chead ahead"><div><h2>${t('console.overview.needs-attention.heading')}</h2>
    <p class="hint">${t('console.overview.needs-attention.hint')}</p></div><span class="acount" id="ov-count">${rows.length}</span></div>
    <div id="attention">${rows.length ? rows.map((r) => html`<div class="todo ${r.level}">
      <span class="aico">${icon('console-attention-' + (ATTN[r.kind] || 'info'))}</span>
      <div class="abody"><span class="atitle" dir="auto">${r.title}</span><span class="asub">${r.at ? t('console.overview.attention.row.detail-at', { detail: r.detail, when: when(r.at) }) : r.detail}</span></div>
      <div class="aacts">${r.action ? html`<button type="button" class="ghost go" @click=${() => (r.kind === 'off' ? setEnabled(true).then(() => loadScreen('site', read, { quiet: true })) : go(TARGET[r.kind] || 'system', CARRY[r.kind]?.(r)))}>${r.action}${icon('console-action-arrow')}</button>` : nothing}
        <button type="button" class="ghost x" aria-label=${t('console.overview.attention.dismiss')} @click=${() => dismiss(r.key)}>${icon('console-attention-dismiss')}</button></div>
    </div>`) : html`<p class="allclear">${t('console.overview.attention.all-clear')}</p>`}</div></section>`;
}

function sitePanel(s, site, d, st) {
  const cost = d?.cost && d?.price?.in != null && d?.price?.out != null
    ? money((d.cost.in_per_1000 * d.price.in + d.cost.out_per_1000 * d.price.out) / 1e9, d.price.currency, 4) : t('console.common.empty-value');
  return html`<div class="sitepanel" id="sitepanel">
    <div class="shead"><span class="mark">${(Array.from(site.name || '?')[0] ?? '?').toUpperCase()}</span>
      <div class="sident"><span class="sname" dir="auto">${site.name}</span><span class="surl">${site.site_url}</span></div>
      ${site.enabled ? html`<span class="pill">${t('console.overview.site-panel.status.connected')}</span>` : html`<span class="pill warn">${t('console.overview.site-panel.status.paused')}</span>`}</div>
    <div class="know"><div class="khead"><span>${t('console.overview.site-panel.knowledge.heading')}</span>${site.indexed_at
      ? html`<span class="pill">${t('console.overview.site-panel.knowledge.ready')}</span>` : html`<span class="pill warn">${t('console.overview.site-panel.knowledge.not-read')}</span>`}</div>
      <div class="kgrid"><div><span>${t('console.overview.site-panel.curated-answers.label')}</span><b>${d ? d.curated.total : site.overrides}</b></div>
        <div><span>${t('console.overview.site-panel.cost-per-answer.label')}</span><b class="sp-cost">${cost}</b></div></div></div>
    <p class="kwhen">${t('console.overview.site-panel.last-read', { when: site.indexed_at ? when(site.indexed_at) : t('console.overview.site-panel.last-read.never') })}</p>
    <div class="foot"><button type="button" class="ghost go" ?disabled=${!!st.reread} @click=${reread}>${icon('console-action-reread')}${st.reread || t('console.overview.site-panel.reread-button')}</button>
      <a class="btnish go" href=${safeHttpUrl(site.site_url) ?? nothing} target="_blank" rel="noopener noreferrer">${icon('console-action-open')}${t('console.overview.site-panel.open-site-link')}</a>
      <button type="button" class="ghost tinted go push" @click=${() => go('settings')}>${icon('console-action-settings')}${t('console.overview.site-panel.settings-button')}</button></div>
    ${st.error ? html`<p class="hint bad">${t('console.overview.site-panel.load-error', { error: st.error })}</p>` : nothing}
  </div>`;
}

export default {
  load(s) { if (currentSite(s)) loadScreen('site', read); },
  desc(s) { return t(currentSite(s) ? 'console.overview.page-head.description' : 'console.overview.page-head.description.no-site'); },
  headExtra(s) {
    const site = currentSite(s);
    if (!site || !site.indexed_at) return nothing;
    return html`<p id="headnote"><span class="dot2"></span><span id="headnote-text">${t('console.overview.head-note', { when: when(site.indexed_at) })}</span></p>`;
  },
  view(s) {
    const site = currentSite(s);
    if (!site) return addSiteView(s);
    const st = slot(s, 'site');
    const d = st.data;
    return html`<div id="overviewcard">${tiles(d)}<div class="ovgrid">${attention(d)}${sitePanel(s, site, d, st)}</div>
      <p class="ovnote">${icon('console-overview-note')}${t('console.overview.footnote')}</p></div>`;
  },
};
