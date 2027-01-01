// deliverAnswer: the only path from model output to a visitor or an
// operator. Every check runs here, in this order: links, the voice,
// phone numbers, emails, the whole-answer refusal, blank answers, citation, found and
// truncation. Every answer path (questions, previews, demonstrations, starter
// drafts) calls it; a path that shows model text without it is a defect.
import { checkLinks, REPAIR_ATTEMPTS_MAX, REPAIR_WORK_MAX } from './answer-linkcheck.js';
import { checkContacts, groundsIndex } from './answer-contacts.js';
import { checkVoice } from './answer-voice.js';
import { cutText } from './cut.js';

export const TRUNCATION_REASONS = Object.freeze(['max_tokens', 'length', 'max_output_tokens']);

/**
 * @typedef {object} DeliveryContext
 * @property {Iterable<string>} allowed      addresses the answer may link to
 * @property {Iterable<string>} [failed]     pages that failed to read this turn (never allowed, never cited)
 * @property {string} grounds                text a phone number or email must appear in
 * @property {Iterable<string>} citable      addresses that may be cited as the source
 * @property {Iterable<{label:string, url:string}>} [offered] the links the model was shown, with their labels
 * @property {unknown} [source]              the model's claimed source
 * @property {unknown} [found]               the model's found field
 * @property {boolean} [salvaged]            the reply was prose salvaged into the schema
 * @property {boolean} [truncated]           the reply was cut off or repaired
 * @property {string|null} [reason]          the provider's stop reason
 * @property {string|null} [notFound]        sentence replacing a refused answer (null: refuse without one)
 * @property {string|null} [cutOff]          note appended to a cut-off answer (null: none)
 */

/** The longest answer text delivered or stored, in characters; a longer reply is cut and counts as cut off. */
export const ANSWER_TEXT_MAX = 64 * 1024;

/** Cuts of an over-long answer, each checked again, before it is refused. */
const CUT_ROUNDS_MAX = 4;

/** A list field of the delivery context, read as a list whatever it holds: an array or a set, else empty. @param {unknown} v @returns {any[]} */
function listOf(v) { return Array.isArray(v) || v instanceof Set ? [...v] : []; }
/** The addresses of a list: anything that is not a string names no address and is left out. @param {unknown} v @returns {string[]} */
function addressesOf(v) { return listOf(v).filter((u) => typeof u === 'string'); }

/**
 * A checked answer cut to at most max characters at the end of its last whole
 * sentence or line, or failing both at its last space: never inside a word, a
 * link or an address that has a space before it. A text with no space before max
 * is one unbroken run and is cut at max.
 * @param {string} s @param {number} max
 */
function cutWhole(s, max) {
  if (s.length <= max) return s;
  const head = cutText(s, max);
  let at = -1;
  for (const m of head.matchAll(/[.!?](?=\s)|\n/g)) at = (m.index ?? 0) + 1;
  if (at > 0) return head.slice(0, at).trimEnd();
  // One unbroken run is cut where it must be; the checks that follow read what is left.
  return head.replace(/\S*$/, '').trimEnd() || head;
}

/**
 * @param {unknown} text the model's answer text
 * @param {DeliveryContext} c
 * @returns {{ok:boolean, answer:string, found:boolean, sources:string[], trace:Record<string, any>}}
 */
export function deliverAnswer(text, c) {
  const failed = new Set(listOf(c.failed));
  const allowed = addressesOf(c.allowed).filter((u) => !failed.has(u));
  const raw = typeof text === 'string' ? text : '';
  const over = raw.length > ANSWER_TEXT_MAX;
  // One repair allowance for the answer: every check of it, before and after a cut, draws on it.
  const repairs = { left: REPAIR_ATTEMPTS_MAX, chars: REPAIR_WORK_MAX };
  const links = checkLinks(over ? cutText(raw, ANSWER_TEXT_MAX) : raw, allowed, repairs);
  const offered = listOf(c.offered).filter((l) => allowed.includes(l?.url));
  const voice = checkVoice(links.text, offered);
  const grounds = groundsIndex(c.grounds);
  const contacts = checkContacts(voice.text, grounds);
  const truncated = over || Boolean(c.truncated) || TRUNCATION_REASONS.includes(String(c.reason ?? ''));
  /** Every rewrite of the answer, in the first check and in every check after a cut. */
  const linksRewritten = links.rewritten, numbersRewritten = contacts.rewritten;
  /** @type {Record<string, any>} */
  const trace = {
    links_rewritten: linksRewritten, links_dropped: links.dropped,
    numbers_rewritten: numbersRewritten, numbers_unverified: contacts.unverifiedNumbers.length,
    emails_unverified: contacts.unverifiedEmails.length, voice_dropped: voice.dropped, voice_trimmed: voice.trimmed, voice_linked: voice.linked,
    contact_unverified: false, blank_answer: false,
    cited: null, cite_rejected: null, truncated,
  };
  const refuse = (/** @type {'contact_unverified'|'blank_answer'} */ why) => {
    trace[why] = true;
    trace.found = false;
    return { ok: false, answer: typeof c.notFound === 'string' ? c.notFound : '', found: false, sources: [], trace };
  };
  if (contacts.unverifiedNumbers.length || contacts.unverifiedEmails.length) return refuse('contact_unverified');
  let answer = contacts.text.trim();
  if (!answer) return refuse('blank_answer');
  // Link rewriting can lengthen the text: the limit holds for what is delivered, its cut-off note included.
  if (answer.length > ANSWER_TEXT_MAX) trace.truncated = true;
  // A cut-off note is appended only where the answer keeps at least half the limit: a note too long for
  // that is left off, and never takes the place of the answer it was written to close.
  const noted = trace.truncated && Boolean(c.cutOff) && String(c.cutOff).length + 2 <= ANSWER_TEXT_MAX / 2;
  const limit = noted ? ANSWER_TEXT_MAX - String(c.cutOff).length - 2 : ANSWER_TEXT_MAX;
  // A cut never leaves part of a checked link or number behind: it ends a sentence or a line, and
  // what is left is checked again, its voice included (an order may have leaned on a link the cut
  // took); a repair that lengthens it past the limit is cut again, shorter.
  for (let round = 0, target = limit; answer.length > limit; round++) {
    if (round === CUT_ROUNDS_MAX) return refuse('blank_answer');
    const l = checkLinks(cutWhole(answer, target), allowed, repairs);
    const v = checkVoice(l.text, offered);
    const again = checkContacts(v.text, grounds);
    // The trace counts every rewrite and every sentence taken out, in the first check and in every check after a cut.
    linksRewritten.push(...l.rewritten);
    trace.links_dropped += l.dropped;
    trace.voice_dropped += v.dropped;
    trace.voice_trimmed += v.trimmed;
    trace.voice_linked += v.linked;
    numbersRewritten.push(...again.rewritten);
    trace.numbers_unverified += again.unverifiedNumbers.length;
    trace.emails_unverified += again.unverifiedEmails.length;
    if (again.unverifiedNumbers.length || again.unverifiedEmails.length) return refuse('contact_unverified');
    const next = again.text.trim();
    if (!next) return refuse('blank_answer');
    target -= Math.max(1, next.length - limit);
    answer = next;
  }
  const note = noted ? String(c.cutOff) : '';
  // A page that failed to read this turn is never cited, as it is never linked.
  const citable = new Set(addressesOf(c.citable).filter((u) => !failed.has(u)));
  const source = typeof c.source === 'string' ? c.source : '';
  const sources = source && citable.has(source) ? [source] : [];
  if (sources.length) trace.cited = source;
  else if (source) trace.cite_rejected = cutText(source, 500);
  const found = c.found === true || (typeof c.found !== 'boolean' && !c.salvaged);
  trace.found = found;
  if (note) answer = cutText(answer ? `${answer}\n\n${note}` : note, ANSWER_TEXT_MAX);
  return { ok: true, answer, found, sources, trace };
}
