// A console rule inside a width query reaches every element it names: no rule outside the
// query that is more specific (a state such as .left or .pending, a parent such as .sdialog)
// keeps a different value of the same property at that width, unless a rule inside a width
// query restates the more specific rule. The rules are read from every console stylesheet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const CSS = new URL('../ui/console/css/', import.meta.url);

function declarations(body) {
  const out = {};
  for (const part of body.split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const prop = part.slice(0, i).trim().toLowerCase();
    if (prop && !prop.startsWith('--')) out[prop] = part.slice(i + 1).trim().replace(/\s+/g, ' ');
  }
  return out;
}

function splitTop(head) {
  const out = []; let depth = 0; let at = 0;
  for (let i = 0; i < head.length; i += 1) {
    if (head[i] === '(') depth += 1; else if (head[i] === ')') depth -= 1;
    else if (head[i] === ',' && depth === 0) { out.push(head.slice(at, i)); at = i + 1; }
  }
  out.push(head.slice(at));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Every rule with the media condition around it (one level of nesting, as the console writes). */
function rulesOf(css, file) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = []; let media = ''; let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    const head = text.slice(i, open).replace(/^[\s}]+/, '').trim();
    if (head.startsWith('@')) {
      if (/^@media/i.test(head)) { media = head; i = open + 1; continue; }
      let depth = 1; let j = open + 1;
      while (j < text.length && depth) { if (text[j] === '{') depth += 1; else if (text[j] === '}') depth -= 1; j += 1; }
      i = j; continue;
    }
    const close = text.indexOf('}', open);
    if (close < 0) break;
    const body = declarations(text.slice(open + 1, close));
    for (const s of splitTop(head)) rules.push({ file, selector: s, media, props: body });
    i = close + 1;
    if (media && /^\s*}/.test(text.slice(i))) { i = text.indexOf('}', i) + 1; media = ''; }
  }
  return rules;
}

function specificity(sel) {
  const s = sel.replace(/::?[\w-]+\(([^)]*)\)/g, ' $1 ').replace(/\s*[>+~]\s*/g, ' ');
  return [(s.match(/#[\w-]+/g) || []).length,
    (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) || []).length,
    (s.match(/(^|[\s(])[a-z][\w-]*|::[\w-]+/gi) || []).length];
}
const cmp = (a, b) => { for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

function chain(sel) {
  return sel.replace(/\s*[>+~]\s*/g, ' ').trim().split(/\s+/)
    .map((c) => new Set(c.match(/#[\w-]+|\.[\w-]+|\[[^\]]*\]|::?[\w-]+(\([^)]*\))?|^[a-z*][\w-]*/gi) || []));
}
const within = (a, b) => [...a].every((x) => b.has(x));
/** Every element the narrow selector matches, the wide one matches too. */
function covers(wide, narrow) {
  const w = chain(wide); const n = chain(narrow);
  if (!w.length || w.length > n.length || !within(w.at(-1), n.at(-1))) return false;
  let i = n.length - 2;
  for (let j = w.length - 2; j >= 0; j -= 1) {
    while (i >= 0 && !within(w[j], n[i])) i -= 1;
    if (i < 0) return false;
    i -= 1;
  }
  return true;
}
const width = (m) => Number((/max-width:\s*(\d+)px/i.exec(m) || [])[1] || 0);

export function overruled(rules) {
  const out = [];
  const wide = rules.filter((r) => !r.media);
  const narrow = rules.filter((r) => width(r.media) > 0);
  for (const r of narrow) {
    for (const [prop, value] of Object.entries(r.props)) {
      for (const w of wide) {
        if (!(prop in w.props) || w.props[prop] === value || w.selector === r.selector) continue;
        if (!covers(r.selector, w.selector) || cmp(specificity(w.selector), specificity(r.selector)) <= 0) continue;
        // Restated: a rule in a query at least as wide, as specific as the outside rule, names the same elements.
        const restated = narrow.some((q) => prop in q.props && width(q.media) >= width(r.media)
          && covers(q.selector, w.selector) && cmp(specificity(q.selector), specificity(w.selector)) >= 0);
        if (!restated) out.push(`${r.file} ${r.media}: ${r.selector} { ${prop}: ${value} } lost to ${w.selector} { ${prop}: ${w.props[prop]} }`);
      }
    }
  }
  return out;
}

const RULES = readdirSync(CSS).filter((f) => f.endsWith('.css')).flatMap((f) => rulesOf(readFileSync(new URL(f, CSS), 'utf8'), f));

test('the reader finds the console\'s width queries', () => {
  assert.ok(RULES.filter((r) => width(r.media)).length > 50);
});

test('every declaration inside a width query reaches every element its selector names', () => {
  assert.deepEqual(overruled(RULES), []);
});
