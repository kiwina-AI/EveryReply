// The sidebar, in its visual order, and the phone drawer.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { update } from '../lib/store.js';
import { navDot, navCount, providerGap } from './readouts.js';
import { go } from './routing.js';
import { GROUPS, setGroup } from '../lib/nav-groups.js';

export { GROUPS };

const DOT_TITLE = { pages: 'console.shell.sidebar.website-pages-dot.title', security: 'console.shell.sidebar.chat-security-dot.title',
  provider: 'console.shell.sidebar.ai-provider-dot.title' };
/** The provider dot names its gap with the title of the Overview row of that gap. */
const GAP_TITLE = { nokey: 'api.overview.attention.nokey.title', llmconfig: 'api.overview.attention.llmconfig.title', nobackup: 'console.shell.sidebar.ai-provider-dot.title' };
const dotTitle = (s, screen) => (screen === 'provider' ? GAP_TITLE[providerGap(s) ?? ''] ?? DOT_TITLE.provider : DOT_TITLE[screen]);

function item(s, screen, slug) {
  const n = navCount(s, screen);
  const dot = navDot(s, screen);
  return html`<button type="button" data-screen=${screen} aria-current=${s.screen === screen ? 'page' : nothing}
    @click=${() => go(screen)}>${icon('console-nav-' + slug)}<span class="lbl">${t('console.shell.sidebar.item.' + slug)}</span>${
    n ? html`<span class="n">${n}</span>` : nothing}${dot ? html`<span id=${'navdot-' + screen} class=${dot} title=${dotTitle(s, screen) ? t(dotTitle(s, screen)) : nothing}></span>` : nothing}</button>`;
}

function toggleGroup(g) {
  update((s) => { setGroup(s, g, s.ui.groups[g] === false); });
}

export function sidebar(s) {
  const open = s.ui.navOpen;
  return html`<nav id="sidebar" class=${open ? 'open' : ''} aria-label=${t('console.shell.sidebar.aria-label')}
      role=${open ? 'dialog' : nothing} aria-modal=${open ? 'true' : nothing}>
    <button type="button" id="navclose" aria-label=${t('console.shell.sidebar.close-button.aria-label')}
      title=${t('console.shell.sidebar.close-button.title')} @click=${() => update((x) => { x.ui.navOpen = false; })}>${icon('console-nav-close')}</button>
    <div id="brand"><img src="/ui/assets/brand/kiwina-mark-44.png" alt="" width="22" height="22"><b><i>${t('signin.brand.mark')}</i>${
      t('console.shell.sidebar.brand').slice(t('signin.brand.mark').length)}</b></div>
    ${GROUPS.map(([g, items]) => {
      const expanded = s.ui.groups[g] !== false;
      return html`<button type="button" class="navgroup" data-group=${g} aria-expanded=${expanded ? 'true' : 'false'}
        aria-controls=${'group-' + g} @click=${() => toggleGroup(g)}>${t('console.shell.sidebar.group.' + g)}</button>
      <div class="navitems ${expanded ? '' : 'collapsed'}" id=${'group-' + g}>${items.map(([sc, slug]) => item(s, sc, slug))}</div>`;
    })}
    <div id="navfoot"><img src="/ui/assets/brand/kiwina-mark-44.png" alt="" width="14" height="14"><span>${
      t('console.shell.sidebar.footer', { version: t('console.shell.version', { version: s.version }) })}</span></div>
  </nav>${open ? html`<div id="scrim" @click=${() => update((x) => { x.ui.navOpen = false; })}></div>` : nothing}`;
}
