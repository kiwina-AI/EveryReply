// multipart/form-data, read whole (bounded by the parser's body limit) and
// split into at most one file and at most 20 text fields. The boundary is the one
// the Content-Type header declares: a body whose first line is another is not a
// form. The first value of a repeated field wins; a field never reaches Object.prototype.
import { safeMap } from '../../../core/src/ids.js';
import { requestContentType } from './client.js';

export const MULTIPART = Object.freeze({ maxFields: 20, maxFieldBytes: 16384, parserFileBytes: 10 * 1024 * 1024 });

/**
 * The body limit of a multipart route whose file is at most fileBytes: the file,
 * every field at its largest, and room for part headers and boundaries. A route
 * sets it as its bodyLimit so that a larger body is refused before it is read.
 * @param {number} fileBytes
 */
export function multipartLimit(fileBytes) {
  return fileBytes + MULTIPART.maxFields * MULTIPART.maxFieldBytes + 64 * 1024;
}

/**
 * The limit in MiB as a refusal names it: rounded from 1 MiB up, and below 1 MiB
 * cut to two significant figures, never shown as 0 and never above the limit.
 * @param {number} bytes
 */
export function limitMb(bytes) {
  const mb = bytes / 1048576;
  if (!(mb > 0)) return 0;
  if (mb >= 1) return Math.round(mb);
  const step = 10 ** (Math.floor(Math.log10(mb)) - 1);
  return Number((Math.floor(mb / step + 1e-9) * step).toPrecision(2));
}

/**
 * Register the parser: the route receives the raw bytes as req.body. Called once
 * by the app builder. A route that reads a file sets its own limit, which is the
 * one honoured; every other route reads a multipart body no larger than any other.
 * @param {any} app @param {number} limit the body limit of a route with none of its own
 */
export function addMultipartParser(app, limit) {
  app.addContentTypeParser('multipart/form-data', { parseAs: 'buffer', bodyLimit: limit },
    (req, body, done) => done(null, declaredBoundaryOpens(requestContentType(req), body) ? body : EMPTY));
}

const EMPTY = Buffer.alloc(0);

/**
 * Whether the body opens with the delimiter of the boundary its Content-Type declares.
 * @param {unknown} contentType @param {Buffer} body
 */
export function declaredBoundaryOpens(contentType, body) {
  const boundary = param(String(contentType ?? ''), 'boundary');
  if (!boundary || boundary.length > 70) return false;
  const open = Buffer.from(`--${boundary}`);
  if (!Buffer.isBuffer(body) || body.length < open.length + 2 || !body.subarray(0, open.length).equals(open)) return false;
  let i = open.length;
  while (body[i] === 0x20 || body[i] === 0x09) i += 1;
  return body[i] === 0x0d && body[i + 1] === 0x0a;
}

const CRLF2 = Buffer.from('\r\n\r\n');

/** A part's headers are a few lines; more is not a form. */
const HEAD_MAX = 8192;
const FILE_NAME_MAX = 255;

/** Every upload's name as any route receives it: no control characters, and a bounded length. @param {string} name */
function cleanName(name) {
  return Array.from(String(name).replace(/[\u0000-\u001f\u007f-\u009f]/g, '')).slice(0, FILE_NAME_MAX).join('');
}

/** A declared media type is a type/subtype token pair or nothing. @param {unknown} v */
function cleanType(v) {
  const m = /^\s*([a-z0-9!#$&^_.+-]{1,63}\/[a-z0-9!#$&^_.+-]{1,63})/i.exec(String(v ?? ''));
  return m ? m[1].toLowerCase() : '';
}

/** @param {string} header @param {string} name */
function param(header, name) {
  const m = new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|([^;]*))`, 'i').exec(header);
  if (!m) return null;
  return m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2].trim();
}

/** filename*=UTF-8''... wins over filename. @param {string} disposition */
function fileNameOf(disposition) {
  const star = param(disposition, 'filename\\*');
  if (star) {
    const m = /^utf-8''(.*)$/i.exec(star);
    if (m) {
      try { return decodeURIComponent(m[1]); } catch { /* malformed escape; the plain filename is used */ }
    }
  }
  return param(disposition, 'filename');
}

/**
 * @typedef {{ok:true, fields:Record<string,string>, file:{name:string, declared:string, bytes:Buffer}|null}
 *   | {ok:false, code:'invalid_format'|'too_many_files'|'too_large'}} Parsed
 */

/**
 * @param {unknown} body the raw bytes (anything else is malformed)
 * @param {{maxFileBytes:number}} limits
 * @returns {Parsed}
 */
export function parseMultipart(body, limits) {
  if (!Buffer.isBuffer(body) || body.length < 4 || body[0] !== 0x2d || body[1] !== 0x2d) return { ok: false, code: 'invalid_format' };
  const eol = body.indexOf('\r\n');
  // A delimiter line may end in transport padding (spaces or tabs) before its line break.
  let end = eol;
  while (end > 0 && (body[end - 1] === 0x20 || body[end - 1] === 0x09)) end -= 1;
  if (eol < 0 || end < 3 || end > 72) return { ok: false, code: 'invalid_format' };
  const delimiter = Buffer.concat([Buffer.from('\r\n'), body.subarray(0, end)]);
  const fields = safeMap();
  let fieldCount = 0;
  let file = null;
  let files = 0;
  let tooLarge = false;
  let pos = eol + 2;
  for (;;) {
    const headEnd = body.indexOf(CRLF2, pos);
    if (headEnd < 0) return { ok: false, code: 'invalid_format' };
    if (headEnd - pos > HEAD_MAX) return { ok: false, code: 'invalid_format' };
    const head = body.subarray(pos, headEnd).toString('utf8');
    const next = body.indexOf(delimiter, headEnd + 4);
    if (next < 0) return { ok: false, code: 'invalid_format' };
    const content = body.subarray(headEnd + 4, next);
    const hdr = safeMap();
    for (const line of head.split('\r\n')) {
      const i = line.indexOf(':');
      if (i > 0) hdr[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    }
    const disposition = hdr['content-disposition'] ?? '';
    const name = param(disposition, 'name') ?? '';
    const filename = fileNameOf(disposition);
    if (filename !== null) {
      files += 1;
      if (files === 1) {
        if (content.length > limits.maxFileBytes) tooLarge = true;
        else file = { name: cleanName(filename), declared: cleanType(hdr['content-type']), bytes: Buffer.from(content) };
      }
    } else {
      fieldCount += 1;
      // Refused as soon as the count passes, not after every field is held in memory.
      if (fieldCount > MULTIPART.maxFields || content.length > MULTIPART.maxFieldBytes) return { ok: false, code: 'invalid_format' };
      if (!(name in fields)) fields[name] = content.toString('utf8');
    }
    pos = next + delimiter.length;
    if (body[pos] === 0x2d && body[pos + 1] === 0x2d) break;
    while (body[pos] === 0x20 || body[pos] === 0x09) pos += 1;
    if (body[pos] !== 0x0d || body[pos + 1] !== 0x0a) return { ok: false, code: 'invalid_format' };
    pos += 2;
  }
  if (files > 1) return { ok: false, code: 'too_many_files' };
  if (tooLarge) return { ok: false, code: 'too_large' };
  return { ok: true, fields, file };
}
