// The Appearance live preview: header and bubble in the accent,
// the greeting, the chat chips and the composer. On phones CSS docks it.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { icon } from '../lib/icons.js';

function channel(hex, i) { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }

/** Relative luminance of #rrggbb (WCAG). */
export function luminance(hex) { return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5); }

/** White on the accent when it reads at 4.5:1, else the console ink. */
export function onAccent(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return '#ffffff';
  return 1.05 / (luminance(hex) + 0.05) >= 4.5 ? '#ffffff' : '#0A0F2C';
}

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
