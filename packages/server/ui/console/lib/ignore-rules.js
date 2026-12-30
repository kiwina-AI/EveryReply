// What "Ignore" and "Stop ignoring" on one page row do to the rule list: each
// changes that one page. A rule that ignores other pages as well is never
// removed from one page's menu, and ignoring a page never ignores another.
import { unmatchedRules, ruleMatcher } from '../../../core/src/excludes.js';

/**
 * @param {{url:string, ignored_by:string|null}[]} pages the listed pages
 * @param {{url:string, ignored_by:string|null}} page the row chosen
 * @param {string[]} lines the rules as they stand
 * @param {string} path the page's own path, the rule added to ignore it
 * @returns {{lines:string[], note:{key:string, params?:object, tone:string}}}
 */
export function ignoreEdit(pages, page, lines, path) {
  if (!page.ignored_by) {
    // The page's path is the rule unless it would ignore another page too; then its whole address.
    const others = pages.filter((o) => o.url !== page.url && !o.ignored_by);
    const wider = unmatchedRules(others, [path]).length === 0;
    return { lines: [...lines, wider ? page.url : path], note: { key: 'console.pages.row.ignore.rule-added', tone: '' } };
  }
  // Every rule that ignores the page goes, or none does: the page is never left
  // ignored by a second rule while the screen says its rule was removed.
  const others = pages.filter((o) => o.url !== page.url);
  let left = lines;
  for (let rule = ruleMatcher(left)(page.url); rule !== null; rule = ruleMatcher(left)(page.url)) {
    if (unmatchedRules(others, [rule]).length === 0) {
      return { lines, note: { key: 'console.pages.row.ignore.covered-by-broader', params: { rule }, tone: 'bad' } };
    }
    const gone = rule;
    left = left.filter((x) => x !== gone);
  }
  return { lines: left, note: { key: 'console.pages.row.ignore.rule-removed', tone: '' } };
}
