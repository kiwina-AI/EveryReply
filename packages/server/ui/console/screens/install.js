// Widget installation: platform picker, steps with the embed
// code, and a drawing of where the code goes. The chosen platform is a
// per-browser convenience kept in local storage.
import { html, nothing } from '../lib/lit.js';
import { t, hasString } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { currentSite, update } from '../lib/store.js';
import { slot } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { exampleShot } from './install-examples.js';

const SCREEN = 'install';
const KEY = 'everyreply.platform';
const PLATFORMS = ['web', 'wordpress', 'wix', 'shopify', 'squarespace'];
const P = (p, k) => t(`console.widget-installation.platform.${p}.${k}`);
const W = (k, params) => t(`console.widget-installation.${k}`, params);

function chosen(st) {
  if (st.platform) return st.platform;
  try { const v = localStorage.getItem(KEY); if (PLATFORMS.includes(v)) return v; } catch (err) { return 'wordpress'; }
  return 'wordpress';
}

function choose(p) {
  update((s) => { slot(s, SCREEN).platform = p; });
  try { localStorage.setItem(KEY, p); } catch (err) { p = String(p); /* storage refused: state holds */ }
}

/** The embed line: the saved Server Address, else this page's origin. */
function embed(s, site) {
  const origin = (s.screens.system?.data?.public_url || location.origin).replace(/\/+$/, '');
  return W('code.snippet', { origin, tenant: site.id });
}

async function copy(text) {
  const scope = forSite();
  const set = (patch) => scope.paint((s) => Object.assign(slot(s, SCREEN), patch));
  try {
    await navigator.clipboard.writeText(text);
    set({ copied: true, copyError: '' });
    setTimeout(() => set({ copied: false }), 1400);
  } catch (err) { set({ copyError: W('code.copy-error') }); }
}

function steps(p) {
  return [1, 2, 3, 4].filter((n) => hasString(`console.widget-installation.platform.${p}.step-${n}.title`))
    .map((n) => html`<li><span class="n">${n}</span><div><b>${P(p, `step-${n}.title`)}</b><p class="hint">${P(p, `step-${n}.hint`)}</p></div></li>`);
}

function view(s) {
  const site = currentSite(s);
  const st = slot(s, SCREEN);
  const p = chosen(st);
  const code = embed(s, site);
  return html`<section class="card"><div class="wshead insthead"><span class="stepnum">1</span><div class="ltext">
      <h2>${W('platform.heading')}</h2><p class="hint">${W('platform.hint')}</p></div></div>
    <div class="platforms" id="platforms" role="group" aria-label=${W('platform.group.aria-label')}>${PLATFORMS.map((x) => html`<button type="button"
      class="platform ${x === p ? 'on' : ''}" data-platform=${x} aria-pressed=${x === p ? 'true' : 'false'} @click=${() => choose(x)}>
      <span class="plogo">${P(x, 'logo')}</span><span><b>${P(x, 'name')}</b><span class="hint">${P(x, 'sub')}</span></span></button>`)}</div></section>
  <section class="card"><div class="wshead insthead"><span class="stepnum">2</span><div class="ltext">
      <h2 id="inst-head">${P(p, 'heading')}</h2><p class="hint" id="inst-lede">${P(p, 'lede')}</p></div></div>
    <div class="instgrid"><ol class="insteps" id="insteps">${steps(p)}</ol>
      <div class="codepanel"><div class="codetop"><b>${W('code.heading')}</b>
        <button type="button" class="ghost go" id="copy" @click=${() => copy(code)}>${st.copied ? W('code.copied') : W('code.copy-button')}</button></div>
        <pre id="embed">${code}</pre>
        <div class="codenote">${icon('console-install-codenote')}<div><p id="inst-note">${P(p, 'note')}</p><p class="hint">${W('code.remove-note')}</p></div></div>
        <p class="hint" id="copymsg">${st.copyError ? html`<span class="bad">${st.copyError}</span>` : nothing}</p></div></div></section>
  <section class="card"><div class="wshead insthead"><span class="stepico">${icon('console-install-step')}</span><div class="ltext">
      <h2 id="exa-head">${W('examples.heading-platform', { platform: P(p, 'name') })}</h2><p class="hint" id="exa-lede">${W('examples.lede')}</p></div></div>
    <div class="examples" id="examples">${[1, 2, 3].map((n) => html`<div class="exa"><div class="top"><span class="n">${n}</span>
      <span>${P(p, `example-${n}.caption`)}</span></div>${exampleShot(p, n)}</div>`)}</div></section>`;
}

export default {
  detail: true,
  plain: true,
  load() {},
  view,
};
