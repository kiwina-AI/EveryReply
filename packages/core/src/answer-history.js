// Conversation history: the turn signature (byte-identical on Node and the
// Worker), acceptance of the client's history (an unsigned turn is
// dropped, so a caller cannot write the assistant's side), and the block the
// model reads.
import { hmac } from './hmac.js';
import { safeEqual } from './safe-equal.js';
import { HISTORY_INTRO, promptLine } from './answer-prompt-text.js';
import { cutText } from './cut.js';

export const HISTORY_TURNS = 6;
export const HISTORY_LIMITS = Object.freeze({ question: 2000, answer: 4000, sources: 5, source: 500 });

/**
 * @typedef {{question:string, answer:string, sources:string[]}} Turn
 */

/**
 * The signature of one turn: HMAC base64url over ["turn", site, question, answer, sources].
 * @param {string} key @param {string} siteId @param {string} question @param {string} answer @param {unknown[]} sources
 */
export function signTurn(key, siteId, question, answer, sources) {
  const list = (Array.isArray(sources) ? sources : []).map((s) => String(s));
  return hmac(key, JSON.stringify(['turn', siteId, String(question), String(answer), list]));
}

/**
 * The client's history, last 6 entries, each kept only with a valid signature
 * for this site and a non-blank question and answer, then trimmed.
 * @param {unknown} raw @param {string} siteId @param {string} key @returns {Promise<Turn[]>}
 */
export async function acceptHistory(raw, siteId, key) {
  if (!Array.isArray(raw) || !key) return [];
  const out = [];
  for (const h of raw.slice(-HISTORY_TURNS)) {
    if (!h || typeof h !== 'object') continue;
    const { question, answer, sources, sig } = /** @type {any} */ (h);
    if (typeof question !== 'string' || typeof answer !== 'string' || typeof sig !== 'string') continue;
    if (sources !== undefined && !Array.isArray(sources)) continue;
    if (!question.trim() || !answer.trim()) continue;
    const list = Array.isArray(sources) ? sources.filter((s) => typeof s === 'string') : [];
    if (list.length !== (sources ?? []).length) continue;
    const expected = await signTurn(key, siteId, question, answer, list);
    if (sig.length !== expected.length || !safeEqual(sig, expected)) continue;
    out.push({
      question: cutText(question, HISTORY_LIMITS.question),
      answer: cutText(answer, HISTORY_LIMITS.answer),
      sources: list.filter((_, i) => i < HISTORY_LIMITS.sources).map((s) => cutText(s, HISTORY_LIMITS.source)),
    });
  }
  return out;
}

/** The conversation block for a prompt, or '' with no history. @param {Turn[]} turns */
export function historyBlock(turns) {
  const recent = (turns ?? []).slice(-HISTORY_TURNS);
  if (recent.length === 0) return '';
  // A visitor wrote the questions and a model the answers: neither may forge a marker or a line.
  const parts = recent.map((h) => {
    let s = `Visitor: ${promptLine(h.question)}\nYou: ${promptLine(h.answer)}`;
    if (h.sources?.length) s += `\n  [sources: ${promptLine(h.sources.join(', '))}]`;
    return s;
  });
  return `${HISTORY_INTRO}\n${parts.join('\n\n')}\n\n`;
}
