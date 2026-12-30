// The conversation inside the frame:
// opening, asking, uploads, history, frame messages and the preview ticket renewal.
import { buildPanel, visitorBubble, botBubble, pendingBubble, choices } from './panel.js';
import { createVerifier, CHALLENGE_MS } from './verify.js';
import { post, postJson } from './net.js';
import { newSessionId, TICKET_RE } from './settings.js';
import { t } from './text.js';
import { el } from './dom.js';
import { cutText } from '../../../core/src/cut.js';
import { askedQuestion } from '../../../core/src/question-max.js';

export const HISTORY_MAX = 6;
export const RENEW_MS = 30000;
/** How long a preview question waits for its first ask ticket. */
export const TICKET_WAIT_MS = 10000;

/**
 * @param {ReturnType<import('./settings.js').readSettings>} st
 * @param {{win?: Window}} [env]
 */
export function startChat(st, env = {}) {
  const win = env.win ?? window;
  const doc = win.document;
  const host = el('div');
  doc.body.appendChild(host);
  const ui = buildPanel(host, st);
  const base = `${st.api}/api/tenants/${encodeURIComponent(st.tenant)}`;
  const sessionId = newSessionId();
  /** @type {Array<{question:string, answer:string, sources:string[], sig:string}>} */
  const history = [];
  let ticket = st.preview ? st.previewAsk : '';
  /** @type {Array<() => void>} */
  const waiting = [];
  /** Whether this chat must carry a ticket: a preview inside its preview window. */
  const needsTicket = () => st.preview && win.top !== win;
  /**
   * A preview question waits for the ticket the top window sends, asking again
   * each second; without one it is never sent as a visitor's would be.
   */
  const ticketReady = () => (!needsTicket() || ticket ? Promise.resolve()
    : new Promise((ok) => {
      const again = win.setInterval(() => win.top?.postMessage({ er: 'pa?' }, '*'), 1000);
      /** @type {any} */
      let timer;
      const done = () => {
        win.clearInterval(again);
        win.clearTimeout(timer);
        const i = waiting.indexOf(done);
        if (i >= 0) waiting.splice(i, 1);
        ok(undefined);
      };
      waiting.push(done);
      timer = win.setTimeout(done, TICKET_WAIT_MS);
    }));
  let busy = false;
  let desk = false;
  const verifier = st.sitekey && !st.preview && !st.tryKey
    ? createVerifier({ sitekey: st.sitekey, passUrl: `${base}/pass`, doc }) : null;

  botBubble(ui.log, st.opening);
  /** @type {HTMLElement|null} */
  let menu = !st.closed && st.menu.length ? choices(ui.log, 'menu', st.menu, (q) => ask(q)) : null;
  /** @type {HTMLElement|null} */
  let chips = null;
  if (verifier) verifier.start();

  const closeChat = () => { if (win.parent !== win) win.parent.postMessage({ er: 'close' }, '*'); };
  ui.close.addEventListener('click', closeChat);
  host.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeChat(); });

  /** Credential handling shared by questions and uploads: reverify and one silent retry. */
  async function send(makeBody, url, isJson) {
    await ticketReady();
    if (needsTicket() && !ticket) return /** @type {import('./net.js').Reply} */ ({ ok: false, network: true });
    const pass = verifier ? await verifier.get() : '';
    const go = (p) => (isJson ? postJson(url, makeBody(p)) : post(url, makeBody(p)));
    let reply = await go(pass);
    if (verifier && reply.ok && reply.body) {
      if (reply.body.code === 'needs_verification') {
        verifier.discard();
        const fresh = await verifier.get(CHALLENGE_MS + 5000);
        if (fresh) reply = await go(fresh);
      } else if (reply.body.reverify === true) {
        verifier.discard();
        verifier.start();
      }
    }
    return reply;
  }

  async function ask(text) {
    // Cut as the server cuts it: the question kept in the history is the one the server signed.
    const question = askedQuestion(text);
    if (!question || busy) return;
    busy = true;
    if (menu) { menu.remove(); menu = null; }
    if (chips) { chips.remove(); chips = null; }
    ui.input.value = '';
    // On a phone the keyboard goes down after sending, uncovering the answer.
    if (!desk) ui.input.blur();
    ui.send.disabled = true;
    ui.file.disabled = true;
    visitorBubble(ui.log, question);
    const pending = pendingBubble(ui.log, true);
    const reply = await send((pass) => {
      const body = { question, history: history.slice(-HISTORY_MAX), session_id: sessionId };
      if (pass) body.pass = pass;
      if (ticket) body.preview_ask = ticket;
      if (st.tryKey) body.try_key = st.tryKey;
      return body;
    }, `${base}/ask`, true);
    pending.remove();
    if (!reply.ok) {
      botBubble(ui.log, t('widget.error.network'));
    } else if (!reply.body) {
      botBubble(ui.log, t('widget.error.unreadable-response'));
    } else if (typeof reply.body.error === 'string' && reply.body.error) {
      botBubble(ui.log, reply.body.error);
    } else {
      const d = reply.body;
      const answer = typeof d.answer === 'string' ? d.answer : '';
      botBubble(ui.log, answer, d.attachment);
      const sources = Array.isArray(d.sources) ? d.sources.filter((s) => typeof s === 'string') : [];
      history.push({ question, answer, sources, sig: typeof d.sig === 'string' ? d.sig : '' });
      while (history.length > HISTORY_MAX) history.shift();
      const next = Array.isArray(d.suggestions) ? d.suggestions.filter((s) => typeof s === 'string' && s.trim()) : [];
      if (next.length) chips = choices(ui.log, 'qr', next, (q) => ask(q));
    }
    busy = false;
    ui.send.disabled = false;
    ui.file.disabled = false;
    if (desk) ui.input.focus();
  }

  async function upload(file) {
    // One request at a time: a question and a file never race into the conversation.
    if (busy) { ui.file.value = ''; return; }
    busy = true;
    ui.send.disabled = true;
    const caption = ui.input.value.trim();
    ui.input.value = '';
    visitorBubble(ui.log, caption ? `${caption}\n${file.name}` : file.name);
    ui.clip.classList.add('busy');
    ui.file.disabled = true;
    const pending = pendingBubble(ui.log, false);
    const reply = await send((pass) => {
      const fd = new FormData();
      fd.append('session_id', sessionId);
      if (pass) fd.append('pass', pass);
      if (ticket) fd.append('preview_ask', ticket);
      if (caption) fd.append('caption', caption);
      fd.append('file', file, file.name);
      return fd;
    }, `${base}/upload`, false);
    pending.remove();
    let text;
    if (!reply.ok) text = t('widget.upload.error.network');
    else if (!reply.body) text = t('widget.upload.error.unreadable-response');
    else if (typeof reply.body.answer === 'string' && reply.body.answer) text = reply.body.answer;
    else if (typeof reply.body.error === 'string' && reply.body.error) text = reply.body.error;
    else text = t('widget.upload.error.generic');
    botBubble(ui.log, text);
    ui.clip.classList.remove('busy');
    ui.file.disabled = false;
    ui.file.value = '';
    busy = false;
    ui.send.disabled = false;
  }

  ui.form.addEventListener('submit', (e) => { e.preventDefault(); ask(ui.input.value); });
  ui.file.addEventListener('change', () => {
    const f = ui.file.files && ui.file.files[0];
    if (f && !st.tryKey) upload(f);
  });

  win.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.er === 'strip' && e.source === win.parent && win.parent !== win) {
      const px = d.px;
      if (typeof px !== 'number' || !Number.isFinite(px) || px < 0 || px > 400) return;
      ui.form.style.paddingBottom = px ? `${px}px` : '';
      if (typeof d.desk === 'boolean') desk = d.desk;
      if (d.focus === true && desk) ui.input.focus();
    } else if (d.er === 'pa' && st.preview && e.source === win.top && win.top !== win) {
      if (typeof d.pa === 'string' && TICKET_RE.test(d.pa)) { ticket = d.pa; for (const w of waiting.splice(0)) w(); }
    }
  });
  // The renewal request carries no ticket: the top window may be on any origin
  // (the console need not be at the widget's address) and its identity cannot be
  // known from here. The top window (the console on its Preview screen, or the
  // Preview shell opened in its own tab) answers only its own frames, judged by
  // window, and the reply is accepted only from the top window.
  if (st.preview && win.top !== win) {
    if (!ticket) win.top?.postMessage({ er: 'pa?' }, '*');
    win.setInterval(() => {
      if (ticket) win.top?.postMessage({ er: 'pa?' }, '*');
    }, RENEW_MS);
  }
  return { ui, ask, upload, history, get ticket() { return ticket; } };
}
