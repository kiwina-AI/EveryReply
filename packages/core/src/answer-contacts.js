// Phone-number and email grounding: a
// contact detail in an answer must appear in the grounds (the context, the
// question and the conversation). A number written differently is rewritten to
// the grounds' form; a range of grounded numbers is accepted; anything else is
// unverified.
import { addressSpans } from './answer-linkcheck.js';

// A colon next to the run only marks a time or a port when a digit sits on its other side:
// "Phone:020-7946-0123" is a number, "12:30" and "host:8080" are not.
// A number broken over lines after a dash (020-, then 7946-, then 0123) reads as one number and is one run.
const PHONE = /(?<!\d)(?<!\d:)\+?\d(?:[\d ().\-\u2010-\u2015]|(?<=[\-\u2010-\u2015] ?)(?:\r?\n|[\r\x85\u2028\u2029])){4,17}\d(?!\d)(?!:\d)/g;
const DATE = [/^\d{4}([-./])\d{1,2}\1\d{1,2}$/, /^\d{1,2}([-./])\d{1,2}\1\d{4}$/];
// An address is read in any script: a letter of another script than the one beside the at sign
// ends it (a Hebrew prefix letter written against hello@bakery.example leaves hello@bakery.example),
// and an accented letter never cuts it short.
const LOCAL_MARK = /[0-9._%+-]/;
const DOMAIN_MARK = /[0-9.-]/;
// The last label is letters, or a whole internationalised label in its ASCII form (xn--p1ai): never cut short.
const DOMAIN = /^[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)*\.(?:xn--[\p{L}\p{N}-]*[\p{L}\p{N}]|\p{L}[\p{L}\p{M}]+)/u;
const SCRIPTS = ['Latin', 'Hebrew', 'Arabic', 'Cyrillic', 'Greek', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Thai', 'Devanagari', 'Armenian', 'Georgian']
  .map((name) => /** @type {[string, RegExp]} */ ([name, new RegExp(`^\\p{Script=${name}}$`, 'u')]));

/** The script of a letter or mark, by name; null for anything else. @param {string} c */
function scriptOf(c) {
  if (!/^[\p{L}\p{M}]$/u.test(c)) return null;
  for (const [name, re] of SCRIPTS) if (re.test(c)) return name;
  return /^\p{M}$/u.test(c) ? 'Mark' : 'Other';
}

/** A character continues an address side whose letters are in one script. @param {string} c @param {RegExp} marks @param {{script:string|null}} side */
function continues(c, marks, side) {
  if (marks.test(c)) return true;
  const sc = scriptOf(c);
  if (sc === null) return false;
  if (sc === 'Mark') return true;
  if (side.script === null) side.script = sc;
  return sc === side.script;
}
// A range is two ends joined by one dash, each end a number or a time or decimal
// written with one point or colon ("2019-2023", "9.00-17.30"); a run of three
// dash-joined groups is a telephone number, never a range.
const RANGE = /^(\d+(?:[.:]\d+)?)\s*[-\u2010-\u2015]\s*(\d+(?:[.:]\d+)?)$/;

/**
 * Two ends read as a range: a time or a decimal at either end ("9.00-17.30"), or
 * two whole numbers of one length rising ("2019-2023"). "555-1234" is not one.
 * @param {string} a @param {string} b
 */
function isRange(a, b) {
  if (/[.:]/.test(a) || /[.:]/.test(b)) return true;
  return a.length === b.length && Number(a) < Number(b);
}

/** @param {string} run */
const digitsOf = (run) => run.replace(/\D/g, '');

/** Phone-shaped runs of a text with their offsets. @param {string} text */
export function phoneRuns(text) {
  const s = String(text ?? '');
  const out = [];
  for (const m of s.matchAll(PHONE)) {
    const run = m[0];
    const n = digitsOf(run).length;
    if (n < 7 || n > 15) continue;
    if (DATE.some((re) => re.test(run))) continue;
    out.push({ run, at: /** @type {number} */ (m.index) });
  }
  return out;
}

/** Email-shaped strings of a text. @param {string} text */
export function emailsIn(text) {
  const s = String(text ?? '');
  const out = [];
  for (let at = s.indexOf('@'); at >= 0; at = s.indexOf('@', at + 1)) {
    const local = { script: null };
    const before = Array.from(s.slice(Math.max(0, at - 64), at));
    let kept = 0;
    // Read from the at sign outward: a letter's script is set by the letter nearest the at sign.
    for (let i = before.length - 1; i >= 0 && continues(before[i], LOCAL_MARK, local); i--) kept += 1;
    const side = { script: null };
    const after = [];
    for (const c of s.slice(at + 1, at + 256)) { if (!continues(c, DOMAIN_MARK, side)) break; after.push(c); }
    const domain = DOMAIN.exec(after.join(''));
    // A mark with no letter before it belongs to the text before the address.
    while (kept > 0 && scriptOf(before[before.length - kept]) === 'Mark') kept -= 1;
    if (kept > 0 && domain) out.push(`${before.slice(before.length - kept).join('')}@${domain[0]}`.replace(/\.+$/, ''));
  }
  return out;
}

/** A host written from www. without a scheme, with its path: never part of a longer word. */
const WWW = /(?<![\p{L}\p{N}_.@/-])www\.[^\s<>()[\]"']+/giu;
/** The host of a www. address names a domain: labels of letters, digits and hyphens, and a top level of letters. */
const WEB_HOST = /^www\.(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)*\p{L}{2,}(?=[/?#:]|$)/iu;

/** A run that may be a host followed by a path, never part of a longer word. */
const HOST_PATH = /(?<![\p{L}\p{N}_.@/-])[\p{L}\p{N}][\p{L}\p{N}.-]*\/[^\s<>()[\]"']*/giu;
/** A host of labels and a top level of letters, then its path. */
const BARE_HOST = /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}\//iu;

/** The spans of the web addresses written without a scheme (www.bakery.example/02079460123): web addresses too, on both sides. @param {string} s */
function wwwSpans(s) {
  // Only a host a browser would open is a web address: www.020-7946-0999 is a number written after www.
  const www = [...s.matchAll(WWW)].filter((m) => WEB_HOST.test(m[0]));
  // A host with a path and no www. (bakery.example/p/02079460123) is a web address as well.
  const bare = [...s.matchAll(HOST_PATH)].filter((m) => BARE_HOST.test(m[0]));
  return [...www, ...bare].map((m) => [/** @type {number} */ (m.index), /** @type {number} */ (m.index) + m[0].length]);
}

/** The text with every web address blanked, positions kept. @param {string} s */
function withoutWebAddresses(s) {
  // One pass over the spans in order: the work is the length of the text, however many addresses it holds.
  const spans = [...addressSpans(s).filter(([x, y]) => /^https?:/i.test(s.slice(x, y))), ...wwwSpans(s)].sort((p, q) => p[0] - q[0]);
  const parts = [];
  let at = 0;
  for (const [a, b] of spans) {
    if (b <= at) continue;
    const from = Math.max(a, at);
    parts.push(s.slice(at, from), ' '.repeat(b - from));
    at = b;
  }
  parts.push(s.slice(at));
  return parts.join('');
}

/**
 * Index the grounds once: phone runs by their digits (first form seen), every
 * number as a word, and the email addresses.
 * @param {string} grounds
 */
/** Characters with no appearance of their own. */
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
// A control character reads as nothing between two digits, and a tab or a form feed reads as a space; line breaks stay:
// \n, \r and U+0085 (NEL, the next-line control) each end a line, and a number split across two lines is two numbers.
const CONTROL = /[\0-\x08\x0e-\x1f\x7f-\x84\x86-\x9f]/g;
const BLANK = /[\t\v\f]/g;

/**
 * The text as a reader reads its contact details: compatibility forms folded
 * (fullwidth digits, styled letters), invisible format characters removed, and
 * every decimal digit of any script written as an ASCII digit.
 * @param {string} s
 */
export function foldContacts(s) {
  // Invisible characters go before composition as well as after it: one between a letter and its mark never keeps the two apart.
  return String(s).replace(CONTROL, '').replace(BLANK, ' ').replace(INVISIBLE, '').normalize('NFKC').replace(INVISIBLE, '').replace(/\p{Nd}/gu, (d) => {
    const c = d.codePointAt(0) ?? 0;
    return c >= 0x30 && c <= 0x39 ? d : String(digitValue(c));
  });
}

/** Each digit's value, found once per character and remembered: the work is linear in the text. */
const DIGIT_VALUES = new Map();

/** @param {number} c a code point of a decimal digit */
function digitValue(c) {
  let v = DIGIT_VALUES.get(c);
  if (v === undefined) {
    // Unicode lays each script's digits out as a run from zero; the run starts where the digits do.
    let start = c;
    while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start -= 1;
    v = (c - start) % 10;
    DIGIT_VALUES.set(c, v);
  }
  return v;
}

export function groundsIndex(grounds) {
  // The grounds are folded by the answer's own walk: one rule on both sides.
  const g = foldMapped(String(grounds ?? '')).folded;
  // A web address is not a source of contact details: its digits are blanked before indexing.
  const text = withoutWebAddresses(g);
  /** @type {Map<string, string>} */
  const phones = new Map();
  for (const { run } of phoneRuns(text)) {
    const d = digitsOf(run);
    if (!phones.has(d)) phones.set(d, run);
  }
  // Grounded addresses are whole addresses, compared exactly (never as a part of a longer one).
  const emails = new Set(emailsIn(text).map((e) => e.toLowerCase()));
  return { phones, numbers: new Set(text.match(/\d+/g) ?? []), emails };
}

/**
 * Check every phone number and email address of an answer against the grounds.
 * Runs inside an address or link target are skipped.
 * @param {string} text @param {ReturnType<typeof groundsIndex>} index
 */
export function checkContacts(text, index) {
  const s = String(text ?? '');
  // A contact is checked as a reader reads it: in another script, in compatibility
  // forms or with invisible characters inside it, it is the contact a reader sees.
  // The check reads the folded text; a rewrite replaces what was written, through the map.
  const { folded, from } = foldMapped(s);
  const spans = [...addressSpans(folded), ...wwwSpans(folded)];
  // The spans merged and in order: whether a run meets one is a binary search.
  const merged = [];
  for (const [x, y] of [...spans].sort((p, q) => p[0] - q[0])) {
    const top = merged[merged.length - 1];
    if (top && x <= top[1]) top[1] = Math.max(top[1], y); else merged.push([x, y]);
  }
  const inSpan = (a, b) => {
    let lo = 0, hi = merged.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (merged[mid][1] <= a) lo = mid + 1; else hi = mid; }
    return lo < merged.length && merged[lo][0] < b;
  };
  const rewritten = [];
  const unverifiedNumbers = [];
  let out = '';
  let last = 0;
  for (const { run, at } of phoneRuns(folded)) {
    if (inSpan(at, at + run.length)) continue;
    const start = from[at][0], end = from[at + run.length - 1][1];
    const written = s.slice(start, end);
    // A grounded range is a range, read before any phone its digits might also spell.
    const range = RANGE.exec(run.trim());
    if (range && isRange(range[1], range[2]) && [range[1], range[2]].flatMap((e) => e.split(/[.:]/)).every((p) => index.numbers.has(p))) continue;
    const known = index.phones.get(digitsOf(run));
    if (known !== undefined) {
      if (known !== written) {
        rewritten.push({ from: written, to: known });
        out += s.slice(last, start) + known;
        last = end;
      }
      continue;
    }
    unverifiedNumbers.push(written);
  }
  out += s.slice(last);
  // An address inside a web address is part of that address, as on the grounds side.
  const unverifiedEmails = emailsIn(withoutWebAddresses(folded)).filter((e) => !index.emails.has(e.toLowerCase()));
  return { text: out, rewritten, unverifiedNumbers, unverifiedEmails };
}

/**
 * The folded text with, for each of its code units, the span of the text it came
 * from: every character is folded with its combining marks, and a rewrite lands on what was written.
 * @param {string} s @returns {{folded:string, from:Array<[number, number]>}}
 */
function foldMapped(s) {
  let folded = '';
  /** @type {Array<[number, number]>} */
  const from = [];
  let i = 0;
  // A character is folded together with the combining marks after it, which
  // composition joins to it, and with any invisible character among those marks;
  // the grounds are folded by this same walk.
  for (const ch of s.match(/[^\p{M}\p{Cf}\p{Default_Ignorable_Code_Point}][\p{M}\p{Cf}\p{Default_Ignorable_Code_Point}]*|[\p{M}\p{Cf}\p{Default_Ignorable_Code_Point}]+/gsu) ?? []) {
    const f = foldContacts(ch);
    for (let k = 0; k < f.length; k++) from.push([i, i + ch.length]);
    folded += f;
    i += ch.length;
  }
  return { folded, from };
}
