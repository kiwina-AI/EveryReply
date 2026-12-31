// Every console string in the table is read by the product: a key is read when
// the source names it, or names a prefix of it that the code completes. The
// keys no source reads yet are listed below; the list may only shrink, and a
// key added to the table and read by nothing fails at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../../', import.meta.url).pathname;
const TABLE = JSON.parse(readFileSync(join(ROOT, 'packages/core/strings.json'), 'utf8'));
const DIRS = ['packages/server/ui', 'packages/server/src', 'packages/core/src', 'packages/widget', 'packages/try'].filter((d) => existsSync(join(ROOT, d)));

const files = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return n === 'node_modules' || n === 'test' ? [] : files(p);
  return /\.(js|mjs|html)$/.test(n) ? [p] : [];
});

/** The console keys no source reads. */
export function unread() {
  const src = DIRS.flatMap((d) => files(join(ROOT, d))).map((f) => readFileSync(f, 'utf8')).join('\n');
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Object.keys(TABLE).filter((k) => k.startsWith('console.')).filter((k) => {
    if (src.includes(k)) return false;
    if (/\.(day|month|one|other)$/.test(k)) return false;
    const parts = k.split('.');
    for (let i = parts.length - 1; i > 1; i -= 1) {
      const pre = parts.slice(0, i).join('.') + '.';
      if (src.includes(pre + '${') || src.includes(`'${pre}'`) || new RegExp(esc(pre) + "'\\s*\\+").test(src)) return false;
    }
    return true;
  }).sort();
}

const KNOWN = new Set(JSON.parse(readFileSync(new URL('./fixtures/console-strings-unread.json', import.meta.url), 'utf8')));

test('no console string is added to the table without a reader', () => {
  const now = unread();
  assert.ok(Object.keys(TABLE).filter((k) => k.startsWith('console.')).length > 500, 'the table holds too few console strings');
  assert.deepEqual(now.filter((k) => !KNOWN.has(k)), []);
});

test('the list of unread console strings holds only keys still unread', () => {
  const now = new Set(unread());
  assert.deepEqual([...KNOWN].filter((k) => !now.has(k)), []);
});
