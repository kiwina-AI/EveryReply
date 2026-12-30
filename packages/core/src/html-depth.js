// A linear pre-pass that bounds element nesting before the HTML tree is built.
// Tree building checks scopes by walking the open-element stack, so a page of
// thousands of unclosed elements costs quadratic time; start tags past the
// depth limit are replaced by a space (their text is kept).
import { Tokenizer, TokenizerMode } from 'parse5';
import { OpenStack } from './open-stack.js';

export const MAX_DEPTH = 512;
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source',
  'track', 'wbr', 'param', 'keygen', 'frame', 'basefont', 'bgsound']);
const OPTIONAL_END = new Set(['li', 'p', 'dt', 'dd', 'option', 'optgroup', 'tr', 'td', 'th', 'thead', 'tbody',
  'tfoot', 'rb', 'rt', 'rtc', 'rp', 'colgroup', 'caption', 'html', 'head', 'body']);
const TEXT_MODE = { title: 'RCDATA', textarea: 'RCDATA', style: 'RAWTEXT', xmp: 'RAWTEXT', iframe: 'RAWTEXT',
  noembed: 'RAWTEXT', noframes: 'RAWTEXT', noscript: 'RAWTEXT', script: 'SCRIPT_DATA', plaintext: 'PLAINTEXT' };
const FOREIGN = new Set(['svg', 'math']);

/**
 * Return the HTML with start tags beyond the nesting limit removed. The depth
 * is over-estimated (only optional-end and void elements are not counted), which
 * errs towards dropping tags only in pathological documents.
 * @param {string} html @param {number} [limit]
 */
export function limitNesting(html, limit = MAX_DEPTH) {
  if (html.length < limit * 3) return html;
  // The admitted open elements, as the tree builder will hold them: an end tag
  // closes only an element it matches (and every element opened after it), never
  // one it does not match, which would let the count fall while the tree grows.
  /** @type {OpenStack<{name:string, foreign:boolean}>} */
  const open = new OpenStack();
  /** @type {[number, number][]} */
  const drop = [];
  const ignore = () => { /* only tags matter to the depth count */ };
  const handler = {
    onComment: ignore, onDoctype: ignore, onEof: ignore, onCharacter: ignore,
    onNullCharacter: ignore, onWhitespaceCharacter: ignore, onParseError: ignore,
    onStartTag(token) {
      const name = token.tagName;
      const mode = Object.hasOwn(TEXT_MODE, name) ? TEXT_MODE[name] : undefined;
      if (mode && !open.top()?.foreign) tokenizer.state = TokenizerMode[mode];
      const foreign = open.top()?.foreign ?? false;
      if (VOID.has(name) || OPTIONAL_END.has(name) || (foreign && token.selfClosing)) return;
      if (open.length >= limit) {
        const loc = token.location;
        if (loc) drop.push([loc.startOffset, loc.endOffset]);
        return;
      }
      open.push({ name, foreign: foreign || FOREIGN.has(name) });
    },
    onEndTag(token) {
      const name = token.tagName;
      if (VOID.has(name) || OPTIONAL_END.has(name)) return;
      open.close(name);
    },
  };
  const tokenizer = new Tokenizer({ sourceCodeLocationInfo: true }, handler);
  tokenizer.write(html, true);
  if (drop.length === 0) return html;
  let out = '';
  let at = 0;
  for (const [s, e] of drop) {
    out += html.slice(at, s) + ' ';
    at = e;
  }
  return out + html.slice(at);
}
