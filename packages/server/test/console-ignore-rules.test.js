// "Stop ignoring" on one page row never removes a rule that ignores other pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import './helpers/browser-modules.js';
import { excludedBy } from '../../core/src/excludes.js';
import { t } from '../../core/src/strings.js';

const { ignoreEdit } = await import('../ui/console/lib/ignore-rules.js');

const U = 'https://www.bakery.example';
const path = fc.array(fc.constantFrom('admin', 'users', 'shop', 'a', 'b'), { minLength: 1, maxLength: 3 }).map((s) => '/' + s.join('/'));

test('property: stopping one page ignoring unignores that page alone, or changes nothing and says which rule covers others', () => {
  fc.assert(fc.property(fc.uniqueArray(path, { minLength: 1, maxLength: 12 }), fc.uniqueArray(path, { minLength: 1, maxLength: 4 }), fc.nat(), (paths, rules, pick) => {
    const pages = paths.map((p) => ({ url: U + p, ignored_by: excludedBy(U + p, rules) }));
    const page = pages[pick % pages.length];
    const edit = ignoreEdit(pages, page, rules, page.url.slice(U.length));
    t(edit.note.key, edit.note.params);
    const after = pages.map((p) => ({ url: p.url, ignored_by: excludedBy(p.url, edit.lines) }));
    for (let i = 0; i < pages.length; i++) {
      if (pages[i].url === page.url) continue;
      assert.equal(Boolean(after[i].ignored_by), Boolean(pages[i].ignored_by), 'no other page changes');
    }
    if (page.ignored_by && edit.note.tone === 'bad') assert.deepEqual(edit.lines, rules);
    // The page's own state is the one the screen says it became.
    if (page.ignored_by && edit.note.tone !== 'bad') assert.equal(excludedBy(page.url, edit.lines), null, 'the page is no longer ignored');
    if (!page.ignored_by) assert.notEqual(excludedBy(page.url, edit.lines), null, 'the page is now ignored');
  }), { numRuns: 500 });
});

test('a rule covering other pages is kept and named', () => {
  const pages = [{ url: `${U}/admin/users`, ignored_by: '/admin' }, { url: `${U}/admin/shop`, ignored_by: '/admin' }];
  const edit = ignoreEdit(pages, pages[0], ['/admin'], '/admin/users');
  assert.deepEqual(edit.lines, ['/admin']);
  assert.equal(t(edit.note.key, edit.note.params), t('console.pages.row.ignore.covered-by-broader', { rule: '/admin' }));
});

test('stopping a page ignoring removes every rule that ignores it alone, or none', () => {
  const pages = [{ url: `${U}/admin/users`, ignored_by: '/admin/users' }, { url: `${U}/shop`, ignored_by: null }];
  const edit = ignoreEdit(pages, pages[0], ['/admin/users', `${U}/admin/users`], '/admin/users');
  assert.equal(excludedBy(`${U}/admin/users`, edit.lines), null);
  assert.equal(edit.note.key, 'console.pages.row.ignore.rule-removed');
});
