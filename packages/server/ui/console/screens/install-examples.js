// The drawings of where the code goes, per platform: a menu with one entry
// marked, a list, or a few lines of a page's code with the script line marked.
import { html } from '../lib/lit.js';
import { t, hasString } from '../lib/t.js';

// Per platform, the kind of each of the three drawings and the marked entry.
const SHOTS = {
  web: [['list'], ['code', false], ['code', true]],
  wordpress: [['menu', 2], ['menu', 4], ['code', true]],
  wix: [['menu', 3], ['list'], ['code', true]],
  shopify: [['menu', 3], ['menu', 2], ['code', true]],
  squarespace: [['menu', 3], ['list'], ['code', true]],
};

function items(p, n) {
  const out = [];
  for (let i = 1; hasString(`console.widget-installation.platform.${p}.example-${n}.item-${i}`); i += 1) {
    out.push(t(`console.widget-installation.platform.${p}.example-${n}.item-${i}`));
  }
  return out;
}

const C = (k) => t(`console.widget-installation.examples.code.${k}`);

/** @param {string} p platform @param {number} n drawing 1-3 */
export function exampleShot(p, n) {
  const [kind, mark] = SHOTS[p][n - 1];
  if (kind === 'menu') return html`<div class="shot"><div class="menu">${items(p, n).map((x, i) => html`<span class=${i + 1 === mark ? 'on' : ''}>${x}</span>`)}</div></div>`;
  if (kind === 'list') {
    const [first, ...rest] = items(p, n);
    return html`<div class="shot"><div class="list"><strong>${first}</strong>${rest.map((x) => html`<span>${x}</span>`)}</div></div>`;
  }
  return html`<div class="shot"><div class="code"><span>${C('main-close')}</span><span class="gap"></span><span class=${mark ? 'em' : 'gap'}>${mark ? C('script') : ''}</span>
    <span class="gap"></span><span class="tag">${C('body-close')}</span><span>${C('html-close')}</span></div></div>`;
}
