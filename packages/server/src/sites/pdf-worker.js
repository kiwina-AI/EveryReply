// Runs inside a worker thread: reads a PDF's text page by page with pdfjs, with
// evaluation of document code switched off, and posts each page's
// text as it is read so the parent keeps what was read if it must stop us.
import { parentPort, workerData } from 'node:worker_threads';
import { cutText } from '../../../core/src/cut.js';

const { data, maxChars, maxPages } = workerData;

async function main() {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let doc;
  try {
    doc = await pdfjs.getDocument({
      data: new Uint8Array(data), isEvalSupported: false, disableFontFace: true, useSystemFonts: false,
      disableAutoFetch: true, disableStream: true, enableXfa: false, verbosity: 0,
    }).promise;
  } catch (err) {
    parentPort.postMessage({ error: cutText(String(err?.message ?? err), 300) });
    return;
  }
  let chars = 0;
  const last = Math.min(doc.numPages, maxPages);
  for (let n = 1; n <= last && chars < maxChars; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    let text = '';
    for (const item of /** @type {any[]} */ (content.items)) {
      if (typeof item.str === 'string') text += item.str;
      text += item.hasEOL ? '\n' : ' ';
      if (text.length >= maxChars - chars) break;
    }
    page.cleanup();
    // Only what the document may still keep crosses to the parent: never more than the cap in all.
    const kept = cutText(text, maxChars - chars);
    chars += kept.length;
    parentPort.postMessage({ page: kept });
  }
  await doc.destroy();
  parentPort.postMessage({ done: true });
}

main().catch((err) => parentPort.postMessage({ failed: cutText(String(err?.message ?? err), 300) }));
