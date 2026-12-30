// The longest question a visitor's chat sends, in code units: the widget and the server cut to it alike.
import { cutText } from './cut.js';

export const QUESTION_MAX = 2000;

/**
 * The question as it is asked, signed and replayed: trimmed, cut, and trimmed again.
 * Every client and server reads a typed question through this one function.
 * @param {unknown} text
 */
export function askedQuestion(text) {
  return cutText(String(text ?? '').trim(), QUESTION_MAX).trim();
}

/**
 * The question as the answer pipeline reads it: askings that differ only in
 * spacing or in the punctuation that closes them ("English", "English?",
 * "English ?") read as one question.
 * @param {string} question
 */
export function questionMeant(question) {
  const t = String(question ?? '').replace(/\s+/g, ' ').replace(/\s+([?!.,;:؟;。？！])/g, '$1').trim();
  const bare = t.replace(/[\s?!.؟;。？！]+$/u, '');
  return bare || t;
}
