// A write under a site's lock reads the row the lock gives it, never a row read
// before the lock was taken: a row read earlier is already stale when the lock
// opens. Subjects are found by search: every write under a site lock in the
// source, with the row's own columns read from the database schema.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { sitesApp, addSite } from '../../../packages/server/test/helpers/sites-app.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Every source file of the product, found by search. */
function sourceFiles() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  for (const pkg of ['core', 'server']) walk(join(ROOT, 'packages', pkg, 'src'));
  return out;
}

/** The columns a site's row carries, from the database schema. */
function rowColumns() {
  const sql = readFileSync(join(ROOT, 'db', 'schema.sql'), 'utf8');
  const at = sql.indexOf('CREATE TABLE IF NOT EXISTS tenants');
  assert.ok(at > 0, 'the tenants table is not in the schema');
  const body = sql.slice(sql.indexOf('(', at) + 1, sql.indexOf(');', at));
  const cols = [...body.matchAll(/^\s{2}([a-z_]+)\s/gm)].map((m) => m[1]).filter((c) => c !== 'id');
  assert.ok(cols.length > 10, `${cols.length} columns read from the schema`);
  return cols;
}

/** The body of the callback a lock is given, with the name the row arrives under. */
function lockedBodies(text) {
  const out = [];
  for (const m of text.matchAll(/siteWrite\([^,]+,[^,]+,\s*(?:async\s*)?\(?([A-Za-z_$][\w$]*)\)?\s*=>\s*/g)) {
    const from = (m.index ?? 0) + m[0].length;
    let depth = 0;
    let end = text.length;
    for (let i = from; i < text.length; i++) {
      const c = text[i];
      if (c === '(' || c === '{') depth += 1;
      else if (c === ')' || c === '}') { depth -= 1; if (depth <= 0) { end = i; break; } }
      else if (depth === 0 && c === ';') { end = i; break; }
    }
    out.push({ row: m[1], body: text.slice(from, end) });
  }
  return out;
}

test('every write under a site lock reads the row the lock gives it', () => {
  const columns = rowColumns();
  const files = sourceFiles();
  assert.ok(files.length > 50, `${files.length} source files`);
  const found = [];
  const stale = [];
  for (const f of files) {
    for (const { row, body } of lockedBodies(f.text)) {
      found.push(`${f.path}:${row}`);
      for (const m of body.matchAll(/\b([A-Za-z_$][\w$]*)\.([a-z_]+)\b/g)) {
        if (m[1] === row || !columns.includes(m[2])) continue;
        stale.push(`${f.path}: ${m[1]}.${m[2]} under the lock, where the lock gives ${row}`);
      }
    }
  }
  assert.ok(found.length >= 4, `${found.length} writes under a site lock`);
  assert.deepEqual([...new Set(stale)].sort(), []);
});

test('a render whose links the row already carries writes nothing when it finishes', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const page = '<html><body><h1>Bakery</h1><a href="https://wa.me/442079460123">WhatsApp us</a></body></html>';
    a.ctx.renderer = { render: async () => page };
    await a.ctx.sites.learner.renderHome(id);
    const links = (await a.store.getTenant(id)).site_links;
    assert.ok(links.length > 0, 'the render showed no action link');
    // The row is emptied, a render begins against the empty row, and the links
    // are put back by another writer while that render is held.
    await a.store.updateTenant(id, { site_links: [] });
    let release = () => {};
    const held = new Promise((r) => { release = r; });
    a.ctx.renderer = { render: async () => { await held; return page; } };
    const rendering = a.ctx.sites.learner.renderHome(id);
    await a.store.updateTenant(id, { site_links: links });
    let writes = 0;
    const update = a.store.updateTenant.bind(a.store);
    a.store.updateTenant = async (...x) => { writes += 1; return update(...x); };
    release();
    await rendering;
    assert.equal(writes, 0, 'the links the row already carries were written again');
    assert.deepEqual((await a.store.getTenant(id)).site_links, links);
  } finally { await a.close(); }
});
