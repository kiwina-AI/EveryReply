// The bubble glyph allow-list: only shape elements and
// geometry or paint attributes, parsed into a list and drawn with createElementNS,
// never through innerHTML. Anything else gives null and the emoji is shown.

const SHAPES = new Set(['svg', 'g', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse']);
const GEOMETRY = new Set(['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height',
  'points', 'viewBox', 'transform', 'stroke-width', 'stroke-linecap', 'stroke-linejoin']);
const PAINT = new Set(['fill', 'stroke']);
const PAINT_VALUE = /^(none|currentColor|#[0-9a-fA-F]{3,8})$/;
const TAG = /<(\/?)([a-zA-Z]+)((?:\s+[a-zA-Z-]+="[^"<>()]*")*)\s*(\/?)>/y;
const ATTR = /\s+([a-zA-Z-]+)="([^"<>()]*)"/g;
export const GLYPH_MAX = 4000;

/**
 * Parses glyph markup into open, close and self-closing tags, or null when any
 * part falls outside the allow-list.
 * @param {unknown} markup
 * @returns {null|Array<{tag:string, close:boolean, self:boolean, attrs:Array<[string,string]>}>}
 */
export function parseGlyph(markup) {
  if (typeof markup !== 'string' || markup.length === 0 || markup.length > GLYPH_MAX) return null;
  const out = [];
  let i = 0;
  while (i < markup.length) {
    const c = markup[i];
    if (c === ' ' || c === '\n' || c === '\t' || c === '\r') { i++; continue; }
    TAG.lastIndex = i;
    const m = TAG.exec(markup);
    if (!m) return null;
    const tag = m[2];
    if (!SHAPES.has(tag)) return null;
    const close = m[1] === '/';
    const self = m[4] === '/';
    if (close && (self || m[3])) return null;
    /** @type {Array<[string,string]>} */
    const attrs = [];
    for (const a of m[3].matchAll(ATTR)) {
      const [, name, value] = a;
      if (GEOMETRY.has(name)) attrs.push([name, value]);
      else if (PAINT.has(name) && PAINT_VALUE.test(value)) attrs.push([name, value]);
      else return null;
    }
    out.push({ tag, close, self, attrs });
    i = TAG.lastIndex;
  }
  return out.length ? out : null;
}

const NS = 'http://www.w3.org/2000/svg';

/**
 * The bubble's 26 px glyph, or null when the markup is refused.
 * @param {unknown} markup
 * @returns {SVGSVGElement|null}
 */
export function buildGlyph(markup) {
  const parts = parseGlyph(markup);
  if (!parts) return null;
  const svg = /** @type {SVGSVGElement} */ (document.createElementNS(NS, 'svg'));
  for (const [k, v] of [['width', '26'], ['height', '26'], ['viewBox', '0 0 24 24'], ['fill', 'none'],
    ['stroke', 'currentColor'], ['stroke-width', '1.8'], ['stroke-linecap', 'round'],
    ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
  /** @type {Element[]} */
  const stack = [svg];
  for (const p of parts) {
    if (p.close) {
      if (stack.length < 2) return null;
      stack.pop();
      continue;
    }
    const node = document.createElementNS(NS, p.tag);
    for (const [k, v] of p.attrs) node.setAttribute(k, v);
    stack[stack.length - 1].appendChild(node);
    if (!p.self) stack.push(node);
  }
  return svg;
}
