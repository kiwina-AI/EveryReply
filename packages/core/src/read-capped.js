// The capped reader of untrusted bytes, always handed a body whose wire
// encoding fetch or the transport has already removed. Bytes are counted as
// they arrive whatever a header says; a body that is itself gzip data (e.g.
// sitemap.xml.gz) is found by its magic bytes and capped unpacked. A corrupt
// stream is a failure, never "empty".
import { ReadError, READ_CODES } from './read-error.js';

export const PAGE_CAP = 2 * 1024 * 1024;
export const ROBOTS_CAP = 512000;
const INPUT_SLACK = 64 * 1024;

/**
 * Iterate the chunks of a body: a web ReadableStream, an async iterable of
 * bytes (a Node response), a Uint8Array or a string.
 * @param {any} source @returns {AsyncGenerator<Uint8Array>}
 */
async function* rawChunksOf(source) {
  if (source == null) return;
  if (typeof source === 'string') { yield new TextEncoder().encode(source); return; }
  if (source instanceof Uint8Array) { yield source; return; }
  if (source instanceof ArrayBuffer) { yield new Uint8Array(source); return; }
  if (typeof source.getReader === 'function') {
    const reader = source.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        yield toBytes(value);
      }
    } finally {
      reader.cancel().catch(() => { /* the stream is already closed or errored */ });
    }
  }
  if (typeof source[Symbol.asyncIterator] === 'function') {
    for await (const c of source) yield toBytes(c);
    return;
  }
  throw new ReadError(READ_CODES.CORRUPT_BODY, { detail: 'unreadable body' });
}

/** Consecutive empty chunks after which a body is judged broken: a stream of nothing never holds a read. */
export const EMPTY_RUN_MAX = 1024;

/**
 * The chunks of a body with every empty chunk left out: a body that yields only
 * empty chunks, without end, is refused as corrupt once EMPTY_RUN_MAX arrive in a row.
 * @param {any} source @returns {AsyncGenerator<Uint8Array>}
 */
async function* chunksOf(source) {
  let empty = 0;
  for await (const c of rawChunksOf(source)) {
    if (c.length === 0) {
      empty += 1;
      if (empty >= EMPTY_RUN_MAX) throw new ReadError(READ_CODES.CORRUPT_BODY, { detail: 'endless empty chunks' });
      continue;
    }
    empty = 0;
    yield c;
  }
}

/** @param {any} c */
function toBytes(c) {
  if (c instanceof Uint8Array) return c;
  if (typeof c === 'string') return new TextEncoder().encode(c);
  if (c instanceof ArrayBuffer) return new Uint8Array(c);
  if (ArrayBuffer.isView(c)) return new Uint8Array(c.buffer, c.byteOffset, c.byteLength);
  throw new ReadError(READ_CODES.CORRUPT_BODY, { detail: 'unreadable chunk' });
}

/** @param {Uint8Array[]} parts @param {number} [limit] */
function join(parts, limit = Infinity) {
  let n = 0;
  for (const p of parts) n += p.length;
  n = Math.min(n, limit);
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    if (at >= n) break;
    const take = Math.min(p.length, n - at);
    out.set(take === p.length ? p : p.subarray(0, take), at);
    at += take;
  }
  return out;
}

/**
 * Feed compressed chunks through a DecompressionStream, counting the output.
 * @returns {Promise<{parts:Uint8Array[], size:number, over:boolean, corrupt:boolean}>}
 */
async function unpack(format, head, rest, cap) {
  const ds = new DecompressionStream(format);
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  const state = { parts: [], size: 0, over: false, corrupt: false, stop: false };
  const drain = (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        state.parts.push(value);
        state.size += value.length;
        if (state.size > cap) { state.over = true; state.stop = true; reader.cancel().catch(() => { /* already cancelled */ }); return; }
      }
    } catch {
      if (!state.over) state.corrupt = true; // the packed stream is corrupt or was cut
      state.stop = true;
    }
  })();
  let input = 0;
  try {
    input += head.length;
    await writer.write(/** @type {any} */ (head));
    for await (const c of rest) {
      if (state.stop) break;
      input += c.length;
      if (input > cap + INPUT_SLACK) { state.over = true; break; }
      await writer.write(c);
    }
    if (!state.stop && !state.over) await writer.close();
    else writer.abort().catch(() => { /* the stream already ended */ });
  } catch {
    if (!state.over) state.corrupt = true;
    writer.abort().catch(() => { /* the stream already errored */ });
  }
  await drain;
  return state;
}

/**
 * Read a body with a byte cap.
 * mode 'refuse': over the cap fails TOO_LARGE; a corrupt stream fails CORRUPT_BODY.
 * mode 'truncate': over the cap keeps the first cap bytes and reports it.
 * @param {any} source
 * @param {{cap?:number, mode?:'refuse'|'truncate', declaredLength?:number|null}} [opts]
 * @returns {Promise<{bytes:Uint8Array, truncated:boolean, compressed:boolean, corrupt:boolean}>}
 */
export async function readCapped(source, opts = {}) {
  const cap = opts.cap ?? PAGE_CAP;
  const mode = opts.mode ?? 'refuse';
  if (mode === 'refuse' && Number.isFinite(opts.declaredLength) && opts.declaredLength > cap) {
    throw new ReadError(READ_CODES.TOO_LARGE);
  }
  const it = chunksOf(source);
  const head = [];
  let headLen = 0;
  while (headLen < 2) {
    const n = await it.next();
    if (n.done) break;
    head.push(n.value);
    headLen += n.value.length;
  }
  const first = join(head);
  const gz = first.length >= 2 && first[0] === 0x1f && first[1] === 0x8b;
  if (gz) {
    const st = await unpack('gzip', first, it, cap);
    if (st.corrupt) {
      if (mode === 'refuse') throw new ReadError(READ_CODES.CORRUPT_BODY);
      return { bytes: join(st.parts, cap), truncated: false, compressed: true, corrupt: true };
    }
    if (st.over && mode === 'refuse') throw new ReadError(READ_CODES.TOO_LARGE);
    return { bytes: join(st.parts, cap), truncated: st.over, compressed: true, corrupt: false };
  }
  /** @type {Uint8Array[]} */
  const parts = [first];
  let size = first.length;
  let over = size > cap;
  if (!over) {
    for await (const c of it) {
      parts.push(c);
      size += c.length;
      if (size > cap) { over = true; break; }
    }
  }
  if (over && mode === 'refuse') throw new ReadError(READ_CODES.TOO_LARGE);
  return { bytes: join(parts, cap), truncated: over, compressed: false, corrupt: false };
}

/**
 * Decode bytes as text: a UTF-16 byte-order mark selects UTF-16, otherwise UTF-8
 * (a UTF-8 mark is dropped). Invalid sequences become U+FFFD, never an error.
 * @param {Uint8Array} bytes
 */
export function decodeText(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Cut text back to its last whole line. With no line break at all the partial
 * single line is kept unless wholeOnly is set (then the result is '').
 * @param {string} text @param {boolean} [wholeOnly]
 */
export function cutToLastLine(text, wholeOnly = false) {
  const i = Math.max(text.lastIndexOf('\n'), text.lastIndexOf('\r'));
  if (i < 0) return wholeOnly ? '' : text;
  return text.slice(0, i + 1);
}

/**
 * Read a body as text under the page cap (refusing above it).
 * @param {any} source @param {{cap?:number, declaredLength?:number|null}} [opts]
 */
export async function readTextCapped(source, opts = {}) {
  const { bytes } = await readCapped(source, { ...opts, mode: 'refuse' });
  return decodeText(bytes);
}

/**
 * Read a robots.txt body: over the cap it is cut to the last whole line; a
 * corrupt gzip keeps the whole lines it yielded, and yielding none is a failure.
 * @param {any} source @param {{cap?:number}} [opts] @returns {Promise<{text:string, truncated:boolean}>}
 */
export async function readRobotsCapped(source, opts = {}) {
  const r = await readCapped(source, { cap: opts.cap ?? ROBOTS_CAP, mode: 'truncate' });
  const text = decodeText(r.bytes);
  if (r.corrupt) {
    const kept = cutToLastLine(text, true);
    if (kept === '') throw new ReadError(READ_CODES.CORRUPT_BODY, { detail: 'corrupt robots.txt' });
    return { text: kept, truncated: true };
  }
  if (r.truncated) return { text: cutToLastLine(text), truncated: true };
  return { text, truncated: false };
}

/**
 * Read a JSON body under a cap; malformed JSON is a failure.
 * @param {any} source @param {number} cap
 */
export async function readJsonCapped(source, cap) {
  const text = await readTextCapped(source, { cap });
  try { return JSON.parse(text); } catch (err) {
    throw new ReadError(READ_CODES.CORRUPT_BODY, { detail: 'malformed JSON', cause: err });
  }
}
