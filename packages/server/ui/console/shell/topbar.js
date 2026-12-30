// The top bar and the amber band under it when the assistant is off.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { currentSite, update } from '../lib/store.js';
import { forSite } from '../lib/site.js';
import { patchSite } from '../lib/sites.js';
import { modelChip, initials } from './readouts.js';
import { go } from './routing.js';
import { meta } from './meta.js';

/** Switches the assistant on or off for the open site (confirm before off). */
export async function setEnabled(on) {
  if (!on && !confirm(t('console.shell.assistant-switch.confirm-off'))) return;
  const scope = forSite();
  scope.paint((s) => { s.ui.switching = true; });
  try {
    await scope.api('/enabled', { method: 'POST', body: { enabled: on } });
    patchSite(scope, { enabled: on });
  } catch (err) {
    if (scope.live()) alert(err.message);
  } finally { scope.paint((s) => { s.ui.switching = false; }); }
}

export function topbar(s) {
  const site = currentSite(s);
  const chip = modelChip(s);
  const who = s.me?.email || '';
  return html`<header>
    <button type="button" id="navtoggle" aria-expanded=${s.ui.navOpen ? 'true' : 'false'} aria-controls="sidebar"
      aria-label=${t('console.shell.topbar.menu-button.aria-label')} title=${t('console.shell.topbar.menu-button.title')}
      @click=${() => update((x) => { x.ui.navOpen = true; })}>${icon('console-menu-open')}<span>${t('console.shell.topbar.menu-button.label')}</span></button>
    <div id="crumb">${site ? html`<span id="crumbsite" title=${site.site_url}>${site.name}</span><span id="crumbsep">${t('console.shell.topbar.crumb.separator')}</span>` : nothing}<span id="wherenow">${t(meta(s.screen).title)}</span></div>
    ${site ? html`<button type="button" id="switchbtn" class=${site.enabled ? 'swpill' : 'swpill off'} ?disabled=${s.ui.switching}
      title=${t(site.enabled ? 'console.shell.assistant-switch.title.on' : 'console.shell.assistant-switch.title.off')}
      @click=${() => setEnabled(!site.enabled)}><span id="switchstate">${t(site.enabled ? 'console.shell.assistant-switch.state.on' : 'console.shell.assistant-switch.state.off')}</span><span class="swtrack"><i></i></span></button>` : nothing}
    ${chip ? html`<button type="button" id="modelchip" class=${chip.cls} title=${t('console.shell.topbar.model-chip.title')} @click=${() => go('provider')}><span class="lamp"></span><span class="mono" id="modelname">${chip.model}</span>${chip.noBackup ? html`<span class="flag" id="modelflag">${t('console.shell.topbar.model-chip.no-backup-flag')}</span>` : nothing}</button>` : nothing}
    <button type="button" id="tryit" ?disabled=${!site} title=${site ? nothing : t('console.shell.try-it.title.no-site')}
      @click=${() => update((x) => { x.ui.tryOpen = true; })}>${icon('console-try-the-assistant')}<span>${t('console.shell.topbar.try-button.label')}</span></button>
    <div class="avatarwrap"><button type="button" id="avatar" aria-label=${t('console.shell.topbar.avatar.aria-label')}
      title=${who ? t('console.shell.avatar.title', { who }) : t('console.shell.topbar.avatar.title')} @click=${() => go('password')}>${initials(who)}</button></div>
  </header>
  ${site && !site.enabled ? html`<div id="switchbar"><span id="switchhint">${t('console.shell.assistant-off-bar.hint')}</span>
    <button type="button" id="switchon" ?disabled=${s.ui.switching} @click=${() => setEnabled(true)}>${t('console.shell.switch-bar.turn-on-button')}</button></div>` : nothing}`;
}
