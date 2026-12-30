// Reading one page into its page model, with the headless-render fallback and
// the empty-body rule: a 2xx whose text is empty is a failure.
import { pageModel, RENDER_TEXT_MIN } from './page-model.js';
import { ReadError, READ_CODES } from './read-error.js';

/**
 * @typedef {(url:string, opts?:object) => Promise<{url:string, status:number, text:string}>} Read
 * @typedef {(url:string) => Promise<string|null>} Render
 */

/**
 * Read a page and build its model. When a renderer is given and the page is
 * thin or needs rendering, the rendered HTML replaces the served HTML only if
 * its text is longer. A renderer failure never fails the page.
 * @param {string} url
 * @param {{read:Read, render?:Render|null, readOptions?:object}} deps
 * @returns {Promise<{url:string, status:number, model:import('./page-model.js').PageModel, rendered:boolean}>}
 */
export async function readPage(url, { read, render = null, readOptions = {} }) {
  const r = await read(url, readOptions);
  let model = pageModel(r.text, r.url);
  let rendered = false;
  if (render && (model.text.length < RENDER_TEXT_MIN || model.needsRendering)) {
    try {
      const html = await render(r.url);
      if (typeof html === 'string' && html) {
        const better = pageModel(html, r.url);
        if (better.text.length > model.text.length) { model = better; rendered = true; }
      }
    } catch { /* a renderer failure never fails the page; the served text stands */ }
  }
  if (model.text === '') throw new ReadError(READ_CODES.EMPTY_BODY, { url: r.url, status: r.status, empty: true });
  return { url: r.url, status: r.status, model, rendered };
}
