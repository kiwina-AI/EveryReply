// The voice check: an answer speaks as the business. A sentence naming the page, the site or a
// source as the holder of the fact is taken out, or loses only its lead-in when a whole clause
// follows. An order to act online in an answer with no link becomes the link the model was shown
// for that action, or is taken out when there is none. No word is ever added or reworded.
import { encodeAddress, tokenize } from './answer-tokens.js';

const HOLDER = String.raw`(?:the|our|this|that|their)\s+(?:web\s?)?(?:page|site|website|source|content)s?`;
const TELLS = String.raw`(?:mentions?|says?|states?|lists?|shows?|notes?|indicates?|describes?|explains?|reads?)`;
const NOT_TELLS = String.raw`(?:does\s+not|doesn['’]t|do\s+not|don['’]t)\s+(?:mention|say|state|list|show|note|indicate|describe)`;
/** A lead-in that can go while the clause after it stands alone. */
const LEAD_INS = [
  new RegExp(String.raw`^(?:according\s+to|per|as\s+(?:stated|noted|listed|mentioned)\s+on)\s+${HOLDER}\s*,\s*`, 'i'),
  new RegExp(String.raw`^${HOLDER}\s+${TELLS}\s+that\s+`, 'i'),
];
/** A sentence naming a holder of the fact anywhere in it. */
const NAMES_HOLDER = [
  new RegExp(String.raw`\b${HOLDER}\s+(?:${TELLS}|${NOT_TELLS})\b`, 'i'),
  new RegExp(String.raw`\b(?:according\s+to|per)\s+${HOLDER}\b`, 'i'),
  new RegExp(String.raw`\bon\s+${HOLDER}\s+it\s+(?:says|states)\b`, 'i'),
];
/** An order to act somewhere: the place it happens is a link, or the order cannot be followed. */
const ACTS = /\b(?:(?:order|book|apply|register|sign\s+up|reserve|subscribe|enrol|enroll)\s+(?:online|now|here|today)|book\s+(?:a|an|your)\s+\w+|reserve\s+(?:a|an|your)\s+\w+|request\s+a\s+consultation)\b/i;
/** A link as the renderer reads one (answer-tokens.js): no space inside its parentheses. */
const ACTS_ALL = new RegExp(ACTS.source, 'gi');
const WEB = /^https?:\/\//i;

/** The links of a text as the renderer draws them, a bare address included, parentheses in an address included. @param {string} s */
function webLinks(s) {
  return tokenize(s).filter((t) => ((t.kind === 'link' || t.kind === 'linkedImage') && WEB.test(t.target))
    || (t.kind === 'bare' && WEB.test(t.url)));
}

/** Every web address a text gives, as a link, a linked image, an image or bare. @param {string} s */
function webAddresses(s) {
  return tokenize(s).flatMap((t) => t.kind === 'link' ? [t.target] : t.kind === 'bare' ? [t.url]
    : t.kind === 'image' ? [t.src] : t.kind === 'linkedImage' ? [t.target, t.src] : []).filter((u) => WEB.test(u));
}

/** Every order to act in a sentence that is not inside a link, in order. @param {string} body */
function actsOutsideLinks(body) {
  const spans = webLinks(body).map((t) => [t.start, t.end]);
  return [...body.matchAll(ACTS_ALL)].filter((m) => !spans.some(([a, b]) => m.index < b && m.index + m[0].length > a));
}

/**
 * The sentences of a text with the space after each, the text rebuilt exactly by joining them.
 * A sentence ends at a run of stops followed by a space, a line end or the end of the text:
 * a stop inside a word, a figure or an address (3.50, www.bakery.example) ends nothing.
 * @param {string} text
 */
export function sentences(text) {
  // A stop followed by closing quotes or brackets ends the sentence as well ("closing is at 6." The ...).
  return text.match(/(?:[^\n.!?]|[.!?]+(?![.!?]|["'\u2019\u201d\u00bb)\]]*(?:\s|$)))*(?:[.!?]+["'\u2019\u201d\u00bb)\]]*(?=\s|$)|\n|$)[^\S\n]*\n*/g)?.filter((s) => s !== '') ?? [];
}

// The sentence's new first word gets a capital, unless the word already has one of its own:
// "eBay" and "iPhone" are names, and keep the case they were written in.
const upper = (s) => s.replace(/^(\s*)(\p{Ll})(?![\p{L}\p{N}'’-]*\p{Lu})/u, (_, sp, c) => sp + c.toUpperCase());

const fold = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** The offered link whose label holds the action's words, or null. @param {string} act @param {{label:string,url:string}[]} offered */
function linkFor(act, offered) {
  const words = fold(act);
  return offered.find((l) => fold(String(l.label ?? '')).includes(words)) ?? null;
}

/** One form of an address for comparing: host in lower case, no fragment, no trailing slash, encoded as the link check writes it. @param {string} u */
function sameUrl(u) {
  const bare = u.replace(/[.,;:!?'"]+$/, '');
  try {
    const x = new URL(bare);
    x.hash = '';
    return encodeAddress(x.href).replace(/\/+(?=$|\?)/, '');
  } catch { return bare; /* not an address, compared as written */ }
}

/**
 * @param {string} text
 * @param {{label:string, url:string}[]} [offered] the links the model was shown, with their labels
 * @returns {{text:string, dropped:number, trimmed:number, linked:number}}
 */
export function checkVoice(text, offered = []) {
  let dropped = 0, trimmed = 0, linkedActs = 0;
  // First every sentence naming a holder of the fact goes, or loses its lead-in: the links an
  // order to act may lean on are those of the answer that is left, never of a sentence taken out.
  const kept = sentences(text).map((s) => {
    const lead = s.match(/^\s*/)[0];
    let body = s.slice(lead.length);
    for (const r of LEAD_INS) {
      const m = body.match(r);
      if (m && body.length > m[0].length) { body = upper(body.slice(m[0].length)); trimmed++; break; }
    }
    // Emphasis around a word never hides the holder: "The page **says**" names it as plainly.
    const plain = body.replace(/\*+|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, '');
    if (NAMES_HOLDER.some((r) => r.test(plain))) { dropped++; return { s, lead, body: null }; }
    return { s, lead, body };
  });
  const left = kept.map((k) => (k.body === null ? '' : k.lead + k.body)).join('');
  /** The addresses the answer left gives, written in any form, for whether a link is already given. */
  const given = new Set(webAddresses(left).map((u) => sameUrl(u)));
  // Whether the finished answer links anywhere is known before any sentence is judged: an order
  // that becomes a link later in the answer counts for an earlier sentence too.
  let linked = webLinks(left).length > 0 || kept.some((k) => k.body !== null
    && actsOutsideLinks(k.body).some((act) => { const to = linkFor(act[0], offered); return to && !given.has(sameUrl(to.url)); }));
  const out = kept.map(({ s, lead, body: b }) => {
    // A sentence taken out leaves its line breaks: a paragraph it closed stays apart from the next.
    const gone = () => /\n*$/.exec(s)?.[0] ?? '';
    if (b === null) return gone();
    let body = b;
    // Each order to act is judged on its own: a link elsewhere in the answer, or elsewhere in its
    // own sentence, is not the link for it; only an order that is itself a link's label has one.
    const acts = actsOutsideLinks(body).map((act) => ({ act, to: linkFor(act[0], offered) }));
    // An order with no link of its own is taken out with its sentence only while the answer, this sentence included, links nowhere.
    if (!linked && acts.length > 0 && acts.every((a) => !a.to)) { dropped++; return gone(); }
    // Every order with a link of its own becomes that link, the last first: an earlier one keeps its place.
    const linking = [];
    for (const a of acts) {
      if (!a.to || given.has(sameUrl(a.to.url))) continue;
      given.add(sameUrl(a.to.url));
      linking.push(a);
    }
    for (const { act, to } of linking.reverse()) {
      // The address is written as the link check writes every kept address: the checked text reads back the same.
      body = `${body.slice(0, act.index)}[${act[0]}](${encodeAddress(to.url)})${body.slice(act.index + act[0].length)}`;
      linked = true;
      linkedActs++;
    }
    return lead + body;
  });
  return { text: out.join(''), dropped, trimmed, linked: linkedActs };
}
