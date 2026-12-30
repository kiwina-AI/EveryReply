// The Preview shell document, GET /demo/:id: toolbar,
// device sizes and the scaled, sandboxed frame of the previewed page. The one
// inline script carries the site and a fresh shell ticket; its sha256 goes in
// the policy for each response.
import { t } from '../../../core/src/strings.js';
import { escHtml, escAttr, escJsonForScript } from '../../../core/src/escape.js';
import { headersFor, inlineScriptHash } from '../../../core/src/headers.js';
import { BASE_CSS, KIWINA_MARK, PREVIEW_ICONS, browserScript } from './assets.js';

const SHELL_CSS = `html:root{--ink:#0b1733;--dim:#5b6b8c;--line:#e2e8f0;--bg:#eef2f8;--card:#fff;--accent:#0066d6}
html,body{height:100%}
body{margin:0;overflow:hidden;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif}
header{flex:none;display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:7px 10px;background:var(--card);border-bottom:1px solid var(--line)}
.tag{display:inline-flex;align-items:center;gap:7px;flex:none;font-weight:700;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#8a5b00;background:#fff4d6;border:1px solid #f0d08a;border-radius:999px;padding:5px 12px}
.tools{display:flex;gap:6px;flex:0 1 auto;min-width:0;margin-inline-start:auto;flex-wrap:wrap}
.tab{display:grid;place-items:center;width:36px;height:36px;border-radius:8px;flex:none;background:var(--accent);color:#fff;text-decoration:none}
.tab:hover{background:#0055b8}
.tab[hidden]{display:none}
button{font:inherit;font-size:13.5px;width:36px;height:36px;padding:0;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
button svg{display:block}
button:hover{border-color:var(--accent)}
button[aria-pressed=true]{background:#0066d6;border-color:#0066d6;color:#fff}
button:disabled{opacity:.45;cursor:default}
button:disabled:hover{border-color:var(--line)}
.wid{display:inline-flex;align-items:center;gap:6px;color:var(--dim);font-size:12.5px}
.wid input{font:inherit;font-size:13.5px;height:36px;width:84px;padding:0 9px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
.wid input:focus{outline:2px solid var(--accent);outline-offset:1px}
#stage{flex:1;min-height:0;display:grid;place-items:center;padding:5px;overflow:hidden}
#hold{position:relative}
#frame{position:absolute;top:0;left:0;transform-origin:top left;background:#fff;border:1px solid #cdd7e5;border-radius:12px;overflow:hidden;box-shadow:0 12px 34px rgba(10,15,44,.14)}
#frame iframe{display:block;width:1px;min-width:100%;height:100%;border:0}
.size{margin:0;color:var(--dim);font-size:11.5px;text-align:center;padding-top:3px;line-height:1.3}
@media (max-width:600px){header{padding:6px 8px;gap:8px}button{width:34px;height:34px}}`;

/** @param {string} kind @param {boolean} pressed */
function deviceButton(kind, pressed) {
  const label = escAttr(t(`preview.shell.device.${kind}`));
  return `<button type="button" data-kind="${kind}" aria-pressed="${pressed}" title="${label}" aria-label="${label}">${PREVIEW_ICONS[kind]}</button>`;
}

/** @param {string} id @param {string} key @param {string} icon @param {string} [extra] */
function iconButton(id, key, icon, extra = '') {
  const label = escAttr(t(key));
  return `<button type="button" id="${id}" title="${label}" aria-label="${label}"${extra}>${icon}</button>`;
}

/**
 * The shell document and its headers.
 * @param {{siteId:string, ticket:string}} o the site id is already checked against the id rule
 * @returns {Promise<{headers:Record<string,string>, body:string}>}
 */
export async function previewShell({ siteId, ticket }) {
  const path = '/demo/' + encodeURIComponent(siteId);
  const script = browserScript('preview-shell.js', escJsonForScript({
    site: siteId, t: ticket, size: t('preview.shell.size'), scaled: t('preview.shell.size-scaled'),
  }));
  const newTab = escAttr(t('preview.shell.new-tab'));
  const body = '<!doctype html><html><head><meta charset="utf-8">'
    + `<title>${escHtml(t('preview.shell.document-title'))}</title>`
    + `<link rel="icon" href="${escAttr(KIWINA_MARK)}">`
    + '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
    + `<style>${SHELL_CSS}\n${BASE_CSS}</style></head><body>`
    + `<header><span class="tag">${escHtml(t('preview.shell.tag'))}</span><div class="tools">`
    + deviceButton('desktop', true) + deviceButton('tablet', false) + deviceButton('mobile', false)
    + `<label class="wid"><input id="dw" type="number" min="320" max="3840" step="10" inputmode="numeric"`
    + ` placeholder="${escAttr(t('preview.shell.width.placeholder'))}" aria-label="${escAttr(t('preview.shell.width.label'))}">`
    + `<span>${escHtml(t('preview.shell.width.unit'))}</span></label>`
    + iconButton('rotate', 'preview.shell.rotate', PREVIEW_ICONS.rotate, ' disabled')
    + iconButton('reload', 'preview.shell.reload', PREVIEW_ICONS.reload)
    + `<a class="tab" id="newtab" href="${escAttr(path)}" target="_blank" rel="noopener" title="${newTab}" aria-label="${newTab}" hidden>${PREVIEW_ICONS.newtab}</a>`
    + '</div></header><main id="stage"><div class="room"><div id="hold"><div id="frame">'
    + `<iframe id="pf" title="${escAttr(t('preview.shell.frame-title'))}" src="${escAttr(`${path}/site?t=${encodeURIComponent(ticket)}`)}"`
    + ' sandbox="allow-scripts allow-popups allow-forms" referrerpolicy="no-referrer"></iframe>'
    + '</div></div><p class="size" id="size"></p></div></main>'
    + `<script>${script}</script></body></html>`;
  return { headers: headersFor('preview-shell', { scriptHash: await inlineScriptHash(script) }), body };
}
