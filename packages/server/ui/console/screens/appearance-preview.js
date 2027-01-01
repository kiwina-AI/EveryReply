// The Appearance live preview: header and bubble in the accent,
// the greeting, the chat chips and the composer. On phones CSS docks it.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { onAccent } from './appearance-colour.js';

/**
 * @param {{title: string, greeting: string, accent: string, position: string, icon: string, image: boolean, chips: string[], siteId: string}} p
 */
export function preview(p) {
  const fg = onAccent(p.accent);
  return html`<div class="apside" id="apside"><h2>${t('console.appearance.preview.heading')}</h2>
    <p class="hint">${t('console.appearance.preview.hint')}</p>
    <span class="apdocktitle">${t('console.appearance.preview.dock-title')}</span>
    <div class="appearprev ${p.position === 'left' ? 'left' : 'right'}" id="appearprev">
      <div class="pvpanel"><div class="pvhead" id="pvhead" style="background:${p.accent};color:${fg}"><b id="pvtitle">${p.title || t('console.appearance.preview.title.fallback')}</b></div>
        <div class="pvbody"><span class="pvbot" id="pvgreet">${p.greeting || t('console.appearance.preview.greeting.fallback')}</span>
          <div class="pvchips" id="pvchips">${p.chips.map((c) => html`<span>${c}</span>`)}</div>
          <div class="pvask">${t('console.appearance.preview.composer')}</div></div></div>
      <div class="pvbubble" id="pvbubble" style="background:${p.accent};color:${fg}">${p.image
        ? html`<img src=${`/api/tenants/${encodeURIComponent(p.siteId)}/bubble.png`} alt="" width="38" height="38">`
        : icon('bubble-' + p.icon, { size: 24 })}</div>
    </div>${nothing}</div>`;
}
