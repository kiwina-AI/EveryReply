// The console layout: sidebar, top bar, page head, the open screen's content and
// the dialogs. Visibility of every container is derived from state.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { currentSite } from '../lib/store.js';
import { SITE_SCREENS } from '../lib/landing.js';
import { sidebar } from './sidebar.js';
import { topbar } from './topbar.js';
import { meta } from './meta.js';
import { go } from './routing.js';
import { idleDialog } from './idle-dialog.js';
import { tryDrawer } from './try-drawer.js';
import { SCREEN_MODULES } from '../screens/index.js';

// Website settings and Preview have no cue; their line stays empty.
const NOSITE_CUE = { install: 'install', appearance: 'appearance', hours: 'hours', pages: 'pages',
  knowledge: 'knowledge', answers: 'answers', chats: 'chats' };

function nosite(screen) {
  return html`<section class="card" id="nosite"><h2>${t('console.no-site.heading')}</h2>
    <p class="hint" id="nositewhy">${NOSITE_CUE[screen] ? t('console.no-site.cue.' + NOSITE_CUE[screen]) : ''}</p>
    <button type="button" data-screen="site" @click=${() => go('site')}>${t('console.no-site.add-button')}</button></section>`;
}

function pagehead(s, mod) {
  if (s.screen === 'demo') return nothing;
  const m = meta(s.screen);
  const desc = mod.desc ? mod.desc(s) : t(m.desc);
  return html`<div id="pagehead"><div><h1 id="ptitle">${t(m.title)}</h1><p id="pdesc">${desc}</p></div>${mod.headExtra ? mod.headExtra(s) : nothing}</div>`;
}

function content(s, mod) {
  const site = currentSite(s);
  const siteScreen = SITE_SCREENS.includes(s.screen);
  if (siteScreen && !site && s.screen !== 'site') return nosite(s.screen);
  if (!mod.detail) return mod.view(s);
  return html`<section class="card ${mod.plain ? 'plain' : ''}" id="detail"><section class="pane" id=${'pane-' + s.screen}>${mod.view(s)}</section></section>`;
}

export function app(s) {
  const mod = SCREEN_MODULES[s.screen];
  // Page scrolling follows state: only the open screen may hold it, and leaving the screen gives it back.
  document.body.classList.toggle('ca-locked', !!mod.locksPage?.(s));
  // The open phone drawer holds the page behind it still.
  document.body.classList.toggle('nav-locked', !!s.ui.navOpen);
  return html`<div id="shell">${sidebar(s)}<div id="pane">${topbar(s)}<main>${pagehead(s, mod)}<div id="content">${content(s, mod)}</div></main></div></div>
    ${idleDialog(s)}${tryDrawer(s)}${mod.dialogs ? mod.dialogs(s) : nothing}`;
}
