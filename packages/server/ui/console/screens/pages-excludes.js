// Website pages: the "Pages to ignore" card. Saving stores the rules and
// re-reads the site; a rule covering the whole site is refused before sending.
import { html, nothing } from '../lib/lit.js';
import { t, tn } from '../lib/t.js';
import { update } from '../lib/store.js';
import { slot, noteView, loadScreen } from '../lib/screen.js';
import { isSeeded } from '../lib/autosave.js';
import { forSite } from '../lib/site.js';
import { patchSite } from '../lib/sites.js';
import { isTooBroad } from '../../../core/src/excludes.js';

function hintWithCode() {
  return t('console.website-pages.ignore.hint').split(/(\/admin|(?<=\s)\*(?=\s))/).map((part, i) => (i % 2 ? html`<code>${part}</code>` : part));
}

async function save(text) {
  const scope = forSite();
  const set = (n) => scope.paint((s) => { slot(s, 'pages').notes.exmsg = n; });
  scope.paint((s) => { slot(s, 'pages').busy = true; });
  set({ text: t('console.pages.excludes.saving'), tone: '' });
  try {
    const r = await scope.api('/excludes', { method: 'POST', body: { excludes: text } });
    patchSite(scope, { excludes: r.excludes });
    const rules = tn('console.pages.excludes.saved.rules', r.excludes.length);
    const outcome = r.pages_indexed === null ? t('console.pages.excludes.saved.not-reread')
      : t('console.pages.excludes.saved.effect', { 'ignored-part': tn('console.pages.excludes.saved.effect.ignored', r.pages_ignored),
        indexed: r.pages_indexed, remain: t(r.pages_indexed === 1 ? 'console.pages.excludes.saved.effect.remain.one' : 'console.pages.excludes.saved.effect.remain.other') });
    const unused = r.unused_rules?.length ? ' ' + (r.unused_rules.length === 1 ? t('console.pages.excludes.unused.one', { rules: r.unused_rules[0] })
      : t('console.pages.excludes.unused.other', { count: r.unused_rules.length, rules: r.unused_rules.join(', ') })) : '';
    scope.paint((s) => { const st = slot(s, 'pages'); st.saved.excludes = r.excludes.join('\n'); st.draft.excludes = undefined; });
    set({ text: t('console.pages.excludes.saved', { 'rules-saved': rules, outcome }) + unused, tone: unused ? 'warn' : 'ok' });
    loadScreen('pages', (sc) => sc.api('/pages'), { quiet: true });
  } catch (err) { set({ text: err.message, tone: 'bad' }); }
  scope.paint((s) => { slot(s, 'pages').busy = false; });
}

export function excludesCard(s, st) {
  const text = st.draft.excludes ?? st.saved?.excludes ?? '';
  const broad = text.split('\n').map((x) => x.trim()).find((x) => isTooBroad(x));
  return html`<section class="card" style="margin-top:16px"><h2>${t('console.website-pages.ignore.heading')}</h2>
    <p class="hint">${hintWithCode()}</p>
    <textarea id="excludes" spellcheck="false" placeholder=${t('console.website-pages.ignore.placeholder')} ?disabled=${!isSeeded(st, 'excludes')}
      .value=${text} @input=${(e) => update((x) => { slot(x, 'pages').draft.excludes = e.target.value; })}></textarea>
    <div class="wpsave"><button type="button" id="exsave" ?disabled=${!!broad || st.busy || !isSeeded(st, 'excludes')} @click=${() => save(text)}>${t('console.website-pages.ignore.save-button')}</button>
      <span class="hint" id="exmsg">${broad ? html`<span class="bad">${t('console.pages.excludes.too-broad', { rule: broad })}</span>` : noteView(st.notes.exmsg)}</span></div></section>`;
}
