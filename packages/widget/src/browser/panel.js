// The chat panel inside the frame: header, AI disclosure, transcript, composer.
// Operator and visitor text is set as text; assistant text goes through the one
// shared renderer (renderAnswerHtml), the only HTML this panel ever inserts.
import { renderAnswerHtml, dirOf } from '../../../core/src/answer-links.js';
import { el, adoptCss } from './dom.js';
import { panelCss } from './styles.js';
import { buildAttachment } from './attachment.js';
import { t } from './text.js';

const CLIP_PATH = 'M21 11l-8.5 8.5a5 5 0 01-7-7L14 4a3.5 3.5 0 015 5l-8.5 8.5a2 2 0 01-3-3L15 6';
const ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain';

/** The attach control's icon, path for path from ASSETS icons/widget-attach.svg. */
function clipIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of [['width', '18'], ['height', '18'], ['viewBox', '0 0 24 24'], ['fill', 'none'],
    ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', CLIP_PATH);
  svg.appendChild(path);
  return svg;
}

/**
 * Builds the panel into a host element filling the frame.
 * @param {HTMLElement} host
 * @param {{title:string, notice:string, tryKey:string, accent:string, onaccent:string, accenttext:string}} st
 */
export function buildPanel(host, st) {
  const root = host.attachShadow({ mode: 'open' });
  adoptCss(root, panelCss(st));
  const panel = el('div', 'panel', { part: 'panel' });
  const hd = el('div', 'hd');
  const title = el('span');
  title.textContent = st.title;
  const x = el('button', 'x', { type: 'button', 'aria-label': t('widget.header.close.aria-label') });
  x.textContent = t('widget.header.close.glyph');
  hd.append(title, x);
  const ai = el('div', 'ai');
  ai.textContent = t('widget.disclosure.ai');
  if (st.tryKey && st.notice) ai.append(el('br'), document.createTextNode(st.notice));
  const log = el('div', 'log');
  const form = /** @type {HTMLFormElement} */ (el('form', 'ask'));
  const clip = el('label', 'clip', { title: t('widget.composer.attach.title'), 'aria-label': t('widget.composer.attach.aria-label') });
  const file = /** @type {HTMLInputElement} */ (el('input', '', { type: 'file', accept: ACCEPT }));
  file.hidden = true;
  clip.append(clipIcon(), file);
  if (st.tryKey) clip.hidden = true;
  const input = /** @type {HTMLInputElement} */ (el('input', 'q', {
    type: 'text', dir: 'auto', autocomplete: 'off', placeholder: t('widget.composer.placeholder'),
  }));
  const send = /** @type {HTMLButtonElement} */ (el('button', 'send', { type: 'submit' }));
  send.textContent = t('widget.composer.send-button');
  form.append(clip, input, send);
  panel.append(hd, ai, log, form);
  root.appendChild(panel);
  keepAtEnd(log);
  return { root, panel, close: x, log, form, clip, file, input, send };
}

/** Keeps the transcript at its end when the frame shrinks under a keyboard. */
function keepAtEnd(log) {
  let atEnd = true;
  log.addEventListener('scroll', () => { atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 4; });
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => { if (atEnd) log.scrollTop = log.scrollHeight; }).observe(log);
  }
}

/** @param {HTMLElement} log */
export function scrollEnd(log) { log.scrollTop = log.scrollHeight; }

/** Visitor bubble: plain text, never markup. Lines are joined with newlines. */
export function visitorBubble(log, text) {
  const b = el('div', 'msg me', { dir: dirOf(text) });
  b.textContent = text;
  log.appendChild(b);
  scrollEnd(log);
  return b;
}

/**
 * Assistant bubble from assistant text through the shared renderer.
 * @param {HTMLElement} log
 * @param {string} text
 * @param {unknown} [attachment]
 */
export function botBubble(log, text, attachment) {
  const b = el('div', 'msg bot', { dir: dirOf(text) });
  b.innerHTML = renderAnswerHtml(text);
  const a = attachment ? buildAttachment(/** @type {any} */ (attachment)) : null;
  if (a) b.appendChild(a);
  log.appendChild(b);
  scrollEnd(log);
  return b;
}

/** Assistant bubble with the ellipsis; animated unless static (upload placeholder). */
export function pendingBubble(log, animated) {
  const b = el('div', 'msg bot', { dir: 'auto' });
  if (animated) {
    const dots = el('span', 'dots');
    dots.textContent = t('widget.pending');
    b.appendChild(dots);
  } else {
    b.textContent = t('widget.pending');
  }
  log.appendChild(b);
  scrollEnd(log);
  return b;
}

/**
 * A column (menu) or row (follow-up chips) of question buttons.
 * @param {HTMLElement} log
 * @param {'menu'|'qr'} kind
 * @param {string[]} questions
 * @param {(q:string)=>void} onPick
 */
export function choices(log, kind, questions, onPick) {
  const box = el('div', kind);
  for (const q of questions) {
    const b = el('button', '', { type: 'button', dir: dirOf(q) });
    b.textContent = q;
    b.addEventListener('click', () => onPick(q));
    box.appendChild(b);
  }
  log.appendChild(box);
  scrollEnd(log);
  return box;
}
