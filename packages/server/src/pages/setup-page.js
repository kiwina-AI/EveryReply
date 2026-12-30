// The first-run pages at GET /setup: the claim page
// and the "setup closed" page. Self-contained: inline styles, inline marks and
// one inline script whose sha256 is in the Content-Security-Policy.
import { t } from '../../../core/src/strings.js';
import { escHtml, escAttr, escJsonForScript } from '../../../core/src/escape.js';
import { headersFor, inlineScriptHash } from '../../../core/src/headers.js';
import { BASE_CSS, KIWINA_MARK, BRAND_MARKS, browserScript } from './assets.js';

const PAGE_CSS = `body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1rem;
background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,-apple-system,Segoe UI,sans-serif}
main{width:100%;max-width:23rem;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1.6rem}
h1{font-size:1.45rem;margin:0 0 .2rem;color:var(--head);letter-spacing:-.01em}
.mark{display:flex;align-items:center;gap:10px;margin:0 0 1rem}
.mark b{font-size:1.05rem;font-weight:700;color:var(--ink);letter-spacing:-.01em;white-space:nowrap}
.mark b i{font-style:normal;font-weight:500;color:var(--good)}
p{margin:.35rem 0;color:var(--dim);font-size:13.5px}
label{display:block;font-weight:600;font-size:.85rem;margin:.95rem 0 .25rem;color:var(--ink)}
input{width:100%;padding:.6rem .7rem;font:inherit;background:#fff;color:var(--ink);border:1px solid var(--field);border-radius:8px}
input:focus{outline:2px solid var(--accent);outline-offset:1px;border-color:var(--accent)}
button{width:100%;margin-top:1.2rem;padding:.7rem;font:inherit;font-weight:600;border:0;border-radius:8px;background:var(--accent);color:#fff;cursor:pointer}
button:hover{filter:brightness(1.08)}
button[disabled]{opacity:.55;cursor:default}
a{color:var(--accent)}
.err{color:var(--bad);min-height:1.2em;font-size:.85rem;margin:.6rem 0 0}
.rule{font-size:.8rem;margin-top:.2rem}
.reveal{display:flex;align-items:center;gap:.4rem;font-weight:400;font-size:.8rem;color:var(--dim);margin:.5rem 0 0;cursor:pointer}
.reveal input{width:auto;margin:0}
.brandbtn{display:flex;align-items:center;justify-content:center;width:100%;height:40px;padding:0;border-radius:4px;cursor:pointer;box-sizing:border-box}
.brandmark{flex:0 0 auto;display:block}
.brandtext{flex:0 1 auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brandbtn:disabled{opacity:.6;cursor:default}
.gbtn{background:#FFFFFF;border:1px solid #747775;color:#1F1F1F;font-family:"Google Sans","Google Sans Text",Roboto,Arial,sans-serif;font-size:14px;line-height:20px;font-weight:500;padding-inline-start:12px;padding-inline-end:12px}
.gbtn:hover{background:#F8F9FA}
.gbtn .brandmark{margin-inline-end:10px}
.msbtn{background:#FFFFFF;border:1px solid #8C8C8C;color:#5E5E5E;font-family:"Segoe UI",system-ui,-apple-system,sans-serif;font-size:15px;line-height:20px;font-weight:400;padding-inline-start:12px;padding-inline-end:12px}
.msbtn:hover{background:#F3F3F3}
.msbtn .brandmark{margin-inline-end:12px}
.alt{display:flex;flex-direction:column;gap:.5rem;margin:1.1rem 0 0;padding-top:1rem;border-top:1px solid var(--line)}
.alt button{margin:0}
@media (max-width:600px){input[type=file]{max-width:100%}input[type=checkbox],input[type=radio]{width:auto;min-width:16px;min-height:16px}}`;

/** The claim script with its words; the same text, and the same hash, on every response. */
const SCRIPT = browserScript('setup-claim.js', escJsonForScript({
  mismatch: t('setup.form.error.mismatch'),
  generic: t('setup.form.error.generic'),
  network: t('setup.form.error.network'),
  rule: t('setup.form.rule'),
}));
const HASH = await inlineScriptHash(SCRIPT);

/** @param {string} titleKey @param {string} content */
function documentOf(titleKey, content) {
  return '<!doctype html><html><head><meta charset="utf-8">'
    + `<title>${escHtml(t(titleKey))}</title>`
    + `<link rel="icon" href="${escAttr(KIWINA_MARK)}">`
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + `<style>${PAGE_CSS}\n${BASE_CSS}</style></head><body><main>`
    + `<div class="mark"><img src="${escAttr(KIWINA_MARK)}" width="26" height="26" alt="" aria-hidden="true">`
    + `<b><i>${escHtml(t('setup.brand.kiwina'))}</i> ${escHtml(t('setup.brand.product'))}</b></div>`
    + content + '</body></html>';
}

/** @param {string} id @param {string} key */
const field = (id, key, attrs) => `<label for="${id}">${escHtml(t(key))}</label><input id="${id}" ${attrs}>`;

/**
 * The claim page. Providers are the configured single sign-on providers, the
 * same list GET /api/sso gives.
 * @param {{providers?:{id:string, label:string}[], https?:boolean}} [o]
 * @returns {{status:number, headers:Record<string,string>, body:string}}
 */
export function claimPage(o = {}) {
  const providers = (o.providers ?? []).filter((p) => p.id === 'google' || p.id === 'microsoft');
  const buttons = providers.map((p) => `<button type="button" class="brandbtn ${p.id === 'google' ? 'gbtn' : 'msbtn'}" data-provider="${escAttr(p.id)}">`
    + `${BRAND_MARKS[p.id]}<span class="brandtext">${escHtml(t('setup.form.sso-button', { provider: p.label }))}</span></button>`).join('');
  const body = documentOf('setup.page.document-title',
    `<h1>${escHtml(t('setup.page.heading'))}</h1><p>${escHtml(t('setup.page.intro'))}</p>`
    + '<form id="claim" novalidate>'
    + field('email', 'setup.form.email.label', 'type="text" inputmode="email" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="username" required autofocus')
    + field('password', 'setup.form.password.label', 'type="password" autocomplete="new-password" required')
    + field('password2', 'setup.form.password-again.label', 'type="password" autocomplete="new-password" required')
    + `<p class="rule"><label class="reveal"><input type="checkbox" id="show"> ${escHtml(t('setup.form.show-passwords'))}</label></p>`
    + '<p class="rule" id="rule"></p><p class="err" id="err" role="alert"></p>'
    + `<button type="submit">${escHtml(t('setup.form.submit'))}</button></form>`
    // The group's divider is drawn even when no provider is configured.
    + `<div class="alt" id="alt">${buttons}</div>`
    + `</main><script>${SCRIPT}</script>`);
  return { status: 200, headers: headersFor('setup', { https: o.https, scriptHash: HASH }), body };
}

/**
 * The "setup closed" page (HTTP 410), the same for every reason.
 * @param {{https?:boolean}} [o]
 */
export function closedPage(o = {}) {
  const words = escHtml(t('setup.closed.next-steps'));
  const link = escHtml(t('setup.closed.sign-in-link'));
  const at = words.indexOf(link);
  const steps = at < 0 ? words : `${words.slice(0, at)}<a href="/">${link}</a>${words.slice(at + link.length)}`;
  const body = documentOf('setup.closed.document-title',
    `<h1>${escHtml(t('setup.closed.heading'))}</h1><p>${escHtml(t('setup.closed.expiry'))}</p><p>${steps}</p></main>`);
  return { status: 410, headers: headersFor('setup', { https: o.https, scriptHash: HASH }), body };
}

/** The sha256 of the claim page's inline script, as sent in its policy. */
export const CLAIM_SCRIPT_HASH = HASH;
