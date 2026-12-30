// Markdown cleaning and chunking of page and document text. The bracket scan is
// linear: each character is visited once, nesting is bounded, and the address
// scan after "](" stops at the first space, bracket or parenthesis.

export const CHUNK = Object.freeze({ min: 40, max: 1500, overlap: 200, word: 1299 });
const MAX_NESTING = 64;
const MAX_TARGET = 2048;

/** End index (exclusive, at ')') of a link target starting at i, or -1. */
function targetEnd(s, i) {
  const stop = Math.min(s.length, i + MAX_TARGET);
  for (let j = i; j < stop; j++) {
    const c = s[j];
    if (c === ')') return j;
    if (c === '(' || c === '[' || c === ']' || c === ' ' || c === '\t' || c === '\n' || c === '\r') return -1;
  }
  return -1;
}

/**
 * Clean markdown: `![x](y)` becomes a space, `[x](y)` becomes x, bare http(s)
 * addresses become a space, space runs collapse, 3+ line breaks become 2.
 * @param {string} text
 */
export function cleanMarkdown(text) {
  const s = String(text);
  /** @type {string[]} */
  let out = [];
  /** @type {{at:number, image:boolean}[]} */
  const open = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '[' && open.length < MAX_NESTING) {
      const image = out.length > 0 && out[out.length - 1] === '!';
      if (image) out.pop();
      open.push({ at: out.length, image });
      out.push(image ? '![' : '[');
      continue;
    }
    if (c === ']' && open.length) {
      const end = s[i + 1] === '(' ? targetEnd(s, i + 2) : -1;
      const o = open.pop();
      if (end >= 0) {
        const label = out.slice(o.at + 1).join('');
        out.length = o.at;
        out.push(o.image ? ' ' : label);
        i = end;
        continue;
      }
    }
    out.push(c);
  }
  return out.join('')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Split a word longer than the limit into pieces (by code point). @param {string} w */
function pieces(w) {
  if (w.length <= CHUNK.word) return [w];
  // Pieces are measured as chunks are, in UTF-16 units, and never split a character.
  const out = [];
  let cur = '';
  for (const ch of w) {
    if (cur.length + ch.length > CHUNK.word) { out.push(cur); cur = ''; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

const HEADING_LINE = /^#{1,3} (.{3,80})$/;

/**
 * Words of a text and the headings with the word index each starts at.
 * @param {string} text
 */
function wordsAndHeadings(text) {
  const words = [];
  const headings = [];
  for (const line of text.split('\n')) {
    const m = line.length <= 84 ? HEADING_LINE.exec(line.trim()) : null;
    if (m) headings.push({ at: words.length, text: m[1].trim() });
    for (const w of line.split(/\s+/)) if (w) words.push(...pieces(w));
  }
  return { words, headings };
}

/**
 * Chunk cleaned text. Each chunk carries a header `<label> | <section>`, or
 * just the label when it has no section.
 * @param {string} text @param {string} label the page slug or document name @returns {{text:string, section:string, header:string}[]}
 */
export function chunkText(text, label) {
  const clean = cleanMarkdown(text);
  if (clean.length <= CHUNK.min) return [];
  const { words, headings } = wordsAndHeadings(clean);
  const spans = [];
  let start = 0;
  while (start < words.length) {
    let len = 0;
    let end = start;
    while (end < words.length) {
      const add = (end > start ? 1 : 0) + words[end].length;
      if (len + add > CHUNK.max && end > start) break;
      len += add;
      end++;
    }
    spans.push([start, end]);
    if (end >= words.length) break;
    let back = end;
    let olen = 0;
    while (back > start + 1 && olen + words[back - 1].length + 1 <= CHUNK.overlap) {
      olen += words[back - 1].length + 1;
      back--;
    }
    start = back;
  }
  const out = [];
  for (const [a, b] of spans) {
    const body = words.slice(a, b).join(' ');
    if (body.length <= CHUNK.min) continue;
    const section = sectionOf(headings, a, b);
    out.push({ text: body, section, header: section ? `${label} | ${section}` : label });
  }
  return out;
}

/** The heading a span opens under plus headings starting inside it, at most 3. */
function sectionOf(headings, a, b) {
  const names = [];
  let under = null;
  for (const h of headings) {
    if (h.at <= a) under = h.text;
    else if (h.at < b) names.push(h.text);
    else break;
  }
  const all = (under ? [under] : []).concat(names);
  return [...new Set(all)].slice(0, 3).join(' / ');
}

/** The label of an uploaded document: its file name, extension removed, - and _ to spaces. @param {string} name */
export function documentLabel(name) {
  const s = String(name);
  const dot = s.lastIndexOf('.');
  const base = dot > 0 ? s.slice(0, dot) : s;
  return base.replace(/[-_]+/g, ' ').trim();
}
