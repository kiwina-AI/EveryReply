// The two pages of EveryReply's own that stand in for the customer's page in
// the Preview frame: the fallback page, which carries
// the assistant, and the holding page, which carries none. Every
// interpolated value is HTML-escaped.
import { t } from '../../../core/src/strings.js';
import { escHtml, escAttr } from '../../../core/src/escape.js';
import { BASE_CSS } from './assets.js';

const FALLBACK_CSS = `body{margin:0;padding:48px 24px;font:16px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0b1733;background:#fff}
main{max-width:34rem;margin:0 auto}
h1{font-size:20px;margin:0 0 10px}
p{color:#5b6b8c;margin:0 0 6px}
p+p{margin:0}`;

const HOLDING_CSS = `html,body{height:100%;margin:0}
body{display:grid;place-items:center;background:#fff;color:#5b6b8c;font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif}
div{display:grid;gap:14px;justify-items:center;padding:24px;text-align:center}
i{display:block;width:180px;height:4px;border-radius:999px;background:#e2e8f0;overflow:hidden;position:relative}
i:after{content:"";position:absolute;inset:0;width:40%;border-radius:999px;background:#0066d6;animation:slide 1.1s ease-in-out infinite}
@keyframes slide{0%{transform:translateX(-100%)}100%{transform:translateX(250%)}}
@media (prefers-reduced-motion:reduce){i:after{animation:none;width:100%}}`;

/** @param {string} css @param {string} content */
const page = (css, content) => '<!doctype html><html><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width,initial-scale=1">'
  + `<title>${escHtml(t('preview.fallback.document-title'))}</title>`
  + `<style>${BASE_CSS}\n${css}</style></head><body>${content}</body></html>`;

/**
 * The fallback page with the live assistant.
 * @param {{reason:string, closing?:string, widgetUrl:string}} o reason and closing are plain text
 */
export function fallbackPage({ reason, closing, widgetUrl }) {
  return page(FALLBACK_CSS, `<main><h1>${escHtml(t('preview.fallback.heading'))}</h1>`
    + `<p>${escHtml(reason)}</p><p>${escHtml(closing ?? t('preview.fallback.closing'))}</p></main>`
    + `<script src="${escAttr(widgetUrl)}" data-preview="1" async></script>`);
}

/** The holding page shown while a render is in progress. */
export function holdingPage() {
  return page(HOLDING_CSS, `<div><i></i><p>${escHtml(t('preview.holding.text'))}</p></div>`);
}
