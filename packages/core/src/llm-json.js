// Lenient reading of a schema reply: one reader for every
// provider. Fences are stripped, a cut-off reply is closed and marked truncated,
// and prose is salvaged for the answer and pick schemas. Parsing work is bounded.
import { LlmError, LLM_CODES } from './llm-error.js';
import { t } from './strings.js';
import { cutText } from './cut.js';

const MAX_BACKTRACK = 200;
const PARSE_BUDGET = 64 * 1024 * 1024;
const CLOSERS = ['', ']}', '}]', ']', '}'];
const URL_RE = /https?:\/\/[^\s<>"'()\]]+/g;

/** One reply's parse budget: the characters the parser may be handed, in total, by every reader of that reply. */
function newBudget() { return { left: PARSE_BUDGET }; }

/** The object a candidate text parses to, charged to the budget first: past the budget nothing is parsed. @param {string} s @param {{left:number}} budget */
function charged(s, budget) {
  if (s.length > budget.left) { budget.left = 0; return undefined; }
  budget.left -= s.length;
  return parseObject(s);
}

/** @param {string} s */
function parseObject(s) {
  try {
    const v = JSON.parse(s);
    // Every reply schema is an object: a list or a bare value is not a reply.
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : undefined;
  } catch {
    return undefined; // not valid JSON; the caller tries the next repair
  }
}

/**
 * The text between two code fences that parses (the outermost pair first),
 * else the first fence's content, else the text. Bounded: 8 by 8 pairs at most.
 * @param {string} text @param {{left:number}} [budget] the reply's parse budget, shared with its other readers
 */
export function stripFences(text, budget = newBudget()) {
  const marks = [];
  for (let i = text.indexOf('```'); i >= 0 && marks.length < 16; i = text.indexOf('```', i + 3)) marks.push(i);
  let first = null;
  // The candidates share the reply's one parse budget: characters handed to the parser, in total.
  const tryParse = (/** @type {string} */ inner) => charged(inner, budget) !== undefined;
  const ends = [...marks, text.length];
  const lastOpen = text.lastIndexOf('```');
  if (marks.length) {
    for (const end of [lastOpen, text.length]) {
      if (end <= marks[0]) continue;
      const inner = text.slice(marks[0] + 3, end).replace(/^(?:json|JSON)?[ \t]*\n?/, '').trim();
      if (tryParse(inner)) return inner;
    }
  }
  for (let k = 0; k < marks.length && k < 8; k++) {
    for (let j = k + 1; j < ends.length && j <= k + 8; j++) {
      const inner = text.slice(marks[k] + 3, ends[j]).replace(/^(?:json|JSON)?[ \t]*\n?/, '').trim();
      if (first === null) first = inner;
      if (tryParse(inner)) return inner;
    }
  }
  return (first ?? text).trim();
}

/**
 * Close a cut-off JSON text at its last complete value: try each point where a
 * string, number, literal or bracket ended, newest first, closing every open
 * bracket; a dangling key or trailing comma fails to parse and is skipped.
 * @param {string} s @param {{left:number}} [budget] the reply's parse budget, shared with its other readers
 * @returns {object|undefined}
 */
export function closeTruncated(s, budget = newBudget()) {
  // The open brackets form a linked list, so each cut records its stack in O(1).
  /** @type {{close:string, up:any}|null} */
  let top = null;
  /** @type {{at:number, top:any}[]} */
  const cuts = [];
  let inStr = false, esc = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (cuts.length > 2 * MAX_BACKTRACK) cuts.splice(0, MAX_BACKTRACK); // only the newest cuts are tried
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') { inStr = false; cuts.push({ at: i + 1, top }); }
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') { top = { close: c === '{' ? '}' : ']', up: top }; cuts.push({ at: i + 1, top }); }
    else if (c === '}' || c === ']') { top = top ? top.up : null; cuts.push({ at: i + 1, top }); }
    else if (/[0-9el]/.test(c)) cuts.push({ at: i + 1, top });
  }
  for (let n = 0, k = cuts.length - 1; k >= 0 && n < MAX_BACKTRACK && budget.left > 0; k--, n++) {
    let close = '';
    for (let node = cuts[k].top; node; node = node.up) close += node.close;
    const cand = s.slice(0, cuts[k].at).replace(/[\s,:]+$/, '') + close;
    const v = charged(cand, budget);
    if (v !== undefined) return v;
  }
  return undefined;
}

/** @param {string} prose */
function salvageAnswer(prose) {
  let text = prose;
  let source = null;
  text = text.replace(/^\s*SOURCE:\s*(\S+)\s*$/im, (m, url) => { source = url; return ''; });
  const found = /"found"\s*:\s*(true|false)/.exec(text);
  text = text.replace(/^\s*answer\s*:\s*/i, '').trim().replace(/^["'](.*)["']$/s, '$1').trim();
  if (!text) return null;
  return { answer: text, found: found ? found[1] === 'true' : null, source };
}

/**
 * Read a model reply as JSON.
 * @param {string} reply
 * @param {'answer'|'pick'|null} [kind]
 * @returns {{value:any, truncated:boolean, salvaged:boolean}}
 */
export function readModelJson(reply, kind = null) {
  // Every candidate text of the reply, from the whole reply to the last repair, is charged to one budget.
  const budget = newBudget();
  const whole = charged(String(reply ?? '').trim(), budget);
  if (whole !== undefined) return { value: whole, truncated: false, salvaged: false };
  const text = stripFences(String(reply ?? ''), budget);
  let v = charged(text, budget);
  if (v !== undefined) return { value: v, truncated: false, salvaged: false };
  // A fence marker inside a string of a whole object after prose is no fence: the object is read as written.
  const raw = String(reply ?? '');
  const rawStart = raw.search(/[{[]/);
  if (rawStart >= 0 && text !== raw.trim()) {
    v = charged(raw.slice(rawStart).trim(), budget);
    if (v !== undefined) return { value: v, truncated: false, salvaged: false };
  }
  const start = text.search(/[{[]/);
  if (start >= 0) {
    const body = text.slice(start);
    v = charged(body, budget);
    if (v !== undefined) return { value: v, truncated: false, salvaged: false };
    let pos = body.length;
    for (let n = 0; n < MAX_BACKTRACK && budget.left > 0; n++) {
      pos = body.lastIndexOf('}', pos - 1);
      if (pos < 0) break;
      const cut = body.slice(0, pos + 1);
      for (const closer of CLOSERS) {
        v = charged(cut + closer, budget);
        if (v !== undefined) return { value: v, truncated: true, salvaged: false };
      }
    }
    v = closeTruncated(body, budget);
    if (v !== undefined) return { value: v, truncated: true, salvaged: false };
  }
  if (kind === 'answer') {
    const a = salvageAnswer(text);
    if (a) return { value: a, truncated: false, salvaged: true };
  }
  if (kind === 'pick') {
    const urls = [...new Set(text.match(URL_RE) ?? [])].slice(0, 5);
    if (urls.length) return { value: { urls }, truncated: false, salvaged: true };
  }
  throw new LlmError(t('api.error.llm.not-json', { text: cutText(text, 200) }), { code: LLM_CODES.NOT_JSON, status: null });
}
