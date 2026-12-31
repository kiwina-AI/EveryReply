// Text of an uploaded document: PDF in an
// isolated worker with no evaluation of document code, stopping at 400,000
// characters, 2000 pages, 30 seconds or 512 MB, keeping what was read when time
// or memory runs out; other files as UTF-16 (byte-order mark) or UTF-8 text.
import { Worker } from 'node:worker_threads';
import { t } from '../../../core/src/strings.js';
import { chunkText, documentLabel } from '../../../core/src/chunk.js';
import { textOfBytes } from '../util/sniff.js';
import { limitConcurrent } from '../util/limit.js';
import { cutText } from '../../../core/src/cut.js';

export const DOC = Object.freeze({ maxBytes: 10 * 1024 * 1024, maxChars: 400000, maxPages: 2000, timeMs: 30000, memoryMb: 512 });
const WORKER = new URL('./pdf-worker.js', import.meta.url);
const oneAtATime = limitConcurrent(1);

/**
 * @param {Uint8Array} bytes @param {{timeMs?:number}} [o]
 * @returns {Promise<{ok:true, text:string, stopped:string|null}|{ok:false, error:string}>}
 */
export function pdfText(bytes, o = {}) {
  return oneAtATime(() => new Promise((resolve) => {
    const pages = [];
    let settled = false;
    const worker = new Worker(WORKER, {
      workerData: { data: bytes, maxChars: DOC.maxChars, maxPages: DOC.maxPages },
      resourceLimits: { maxOldGenerationSizeMb: DOC.memoryMb },
      stdout: true, stderr: true,
    });
    // What the reader writes is never shown: it is read off and dropped, never held until the worker ends.
    worker.stdout.resume();
    worker.stderr.resume();
    const finish = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate().catch(() => { /* the worker has already ended */ });
      resolve(v);
    };
    const kept = (stopped) => ({ ok: true, text: cutText(pages.join('\n\n'), DOC.maxChars), stopped });
    const timer = setTimeout(() => finish(kept('time')), o.timeMs ?? DOC.timeMs);
    worker.on('message', (m) => {
      if (typeof m?.page === 'string') pages.push(m.page);
      else if (m?.done) finish(kept(null));
      else if (typeof m?.error === 'string') finish({ ok: false, error: m.error });
      else if (typeof m?.failed === 'string') finish(pages.length ? kept('error') : { ok: false, error: m.failed });
    });
    worker.on('error', (/** @type {any} */ err) => finish(pages.length || err?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? kept('memory') : { ok: false, error: cutText(String(err?.message ?? err), 300) }));
    worker.on('exit', () => finish(kept('exit')));
  }));
}

/**
 * Text of a non-PDF upload, or the binary refusal.
 * @param {Buffer} b @returns {{ok:true, text:string}|{ok:false, error:string}}
 */
export function plainText(b) {
  // The whole file is read by the one rule every kept text upload meets.
  const text = textOfBytes(b);
  return text === null ? { ok: false, error: t('api.error.docs.binary') } : { ok: true, text };
}

/** PDF when the declared type contains "pdf" or the name ends ".pdf". @param {string} declared @param {string} name */
export function isPdfUpload(declared, name) {
  return /pdf/i.test(declared) || /\.pdf$/i.test(name);
}

/**
 * Extract and chunk a document.
 * @param {{name:string, declared:string, bytes:Buffer}} file
 * @returns {Promise<{ok:true, chunks:{text:string, header:string}[]}|{ok:false, error:string}>}
 */
export async function extractDocument(file) {
  const r = isPdfUpload(file.declared, file.name) ? await pdfText(file.bytes) : plainText(file.bytes);
  if (r.ok === false) return r;
  const chunks = chunkText(cutText(r.text, DOC.maxChars), documentLabel(file.name)).map((c) => ({ text: c.text, header: c.header }));
  if (!chunks.length) return { ok: false, error: t('api.error.docs.no-text') };
  return { ok: true, chunks };
}
