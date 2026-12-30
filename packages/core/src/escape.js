// One escaper per output context. Every page, the widget included, imports these.
const HTML = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Text placed between tags. */
export function escHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => HTML[c]);
}

/** Text placed inside a quoted attribute value. */
export function escAttr(value) {
  return String(value ?? '').replace(/[&<>"'`=]/g, (c) => HTML[c] ?? `&#${c.charCodeAt(0)};`);
}

/** A value embedded as JSON inside a <script> element. */
export function escJsonForScript(value) {
  return JSON.stringify(value ?? null)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}
