// The console's answer to the preview chat's ask-ticket renewal ("pa?"). While
// the Preview screen shows a site, a request from the preview frame or a frame
// nested inside it (up to four parent levels) gets a fresh ticket from the
// server, posted back to the asking window if the same site is still showing.
// Senders are judged by window, never by origin; anything else costs nothing.
import { api } from './net.js';
import { state, currentSite } from './store.js';

const LEVELS = 4;

/** @param {any} w @param {any} frame */
function withinFrame(w, frame) {
  for (let i = 0; i <= LEVELS && w; i += 1) {
    if (w === frame) return true;
    if (w === w.parent) return false;
    w = w.parent;
  }
  return false;
}

/** @param {Window} [win] */
export function answerPreviewRenewals(win = window) {
  win.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || typeof m !== 'object' || m.er !== 'pa?' || !e.source) return;
    if (state.boot !== 'ready' || state.screen !== 'demo') return;
    const site = currentSite(state);
    const frame = win.document.getElementById('demo-frame');
    if (!site || !(frame instanceof HTMLIFrameElement) || !withinFrame(e.source, frame.contentWindow)) return;
    const asker = /** @type {Window} */ (e.source);
    const held = typeof m.pa === 'string' ? m.pa.slice(0, 1000) : '';
    const path = `/demo/${encodeURIComponent(site.id)}/ask-ticket${held ? '?pa=' + encodeURIComponent(held) : ''}`;
    api(path).then((r) => {
      if (state.screen !== 'demo' || currentSite(state)?.id !== site.id) return;
      if (r && typeof r.pa === 'string') asker.postMessage({ er: 'pa', pa: r.pa }, '*');
    }).catch(() => null);
  });
}
