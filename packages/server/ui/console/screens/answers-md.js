// Editor HTML to the stored Markdown through turndown, configured with atx
// headings, "-" bullets, "*" emphasis and underline written as __x__.
import TurndownService from '../../../vendor/turndown/turndown.browser.es.js';

const td = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', emDelimiter: '*' });
td.addRule('underline', { filter: ['u'], replacement: (content) => `__${content}__` });

/** @param {HTMLElement|string} root the editor content element or its HTML @returns {string} */
export function toMarkdown(root) {
  return td.turndown(typeof root === 'string' ? root : root.innerHTML).trim();
}

/** Plain text of an answer for the one-line list preview. */
export function plain(md) {
  return String(md || '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|__|\*/g, '')
    .replace(/^\s*(?:[-*]|\d+[.)]|#+)\s+/gm, '').replace(/\s+/g, ' ').trim();
}
