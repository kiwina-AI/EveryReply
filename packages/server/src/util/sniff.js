// The reader of a file's type: decided from the bytes, never from a
// filename or a declared type. SVG is never an image (it can carry script).

/**
 * @typedef {{mime:string, ext:string, inline:boolean}} Sniffed
 */

/** The eight bytes every PNG file starts with (PNG specification, section 5.2). */
const PNG_SIGNATURE = Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const IMAGES = [
  { mime: 'image/png', ext: 'png', min: 9, test: (b) => PNG_SIGNATURE.every((x, i) => b[i] === x) },
  { mime: 'image/jpeg', ext: 'jpg', min: 4, test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/gif', ext: 'gif', min: 7, test: (b) => ascii(b, 0, 'GIF8') },
  { mime: 'image/webp', ext: 'webp', min: 13, test: (b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP') },
];

/** @param {Uint8Array} b @param {number} at @param {string} s */
function ascii(b, at, s) {
  for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false;
  return true;
}

/** No control character other than tab, line feed and carriage return. @param {string} s */
function cleanText(s) {
  return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(s);
}

/**
 * The reading of bytes as text, for every upload the product keeps as text:
 * decoded as decodeTextBytes does, and refused (null) when any part of the file
 * carries a control character other than tab, line feed and carriage return.
 * @param {Uint8Array} b @returns {string|null}
 */
export function textOfBytes(b) {
  const s = decodeTextBytes(b);
  return s !== null && cleanText(s) ? s : null;
}

/**
 * Decode text bytes: a UTF-16 byte-order mark decodes UTF-16 (no replacement
 * characters allowed); otherwise UTF-8, or Latin-1 when not valid UTF-8.
 * @param {Uint8Array} b @returns {string|null} null when a UTF-16 body is malformed
 */
export function decodeTextBytes(b) {
  if (b.length >= 2 && ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff))) {
    const le = b[0] === 0xff;
    const body = b.subarray(2);
    if (body.length % 2 !== 0) return null;
    try {
      return new TextDecoder(le ? 'utf-16le' : 'utf-16be', { fatal: true }).decode(body);
    } catch {
      return null; // an unpaired surrogate; not text
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    // not UTF-8; read as Latin-1 (ISO-8859-1), each byte the character of its own number. The
    // decoder's 'latin1' label is windows-1252, which would read the control bytes 0x80-0x9F as letters.
    return Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('latin1');
  }
}

/**
 * The character set decodeTextBytes reads a text file in, named as a Content-Type header names it:
 * a file served as its own bytes is labelled with the encoding it was read in.
 * @param {Uint8Array} b
 */
export function textCharset(b) {
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return 'utf-16le';
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return 'utf-16be';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b);
    return 'utf-8';
  } catch {
    return 'iso-8859-1';
  }
}

/**
 * The type of a file from its bytes, or null when it is none of the accepted
 * types (PNG, JPEG, GIF, WebP, PDF, plain text).
 * @param {Uint8Array} bytes @param {{maxText?:number}} [o]
 * @returns {Sniffed|null}
 */
export function sniffType(bytes, o = {}) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(0);
  for (const i of IMAGES) if (b.length >= i.min && i.test(b)) return { mime: i.mime, ext: i.ext, inline: true };
  if (b.length >= 6 && ascii(b, 0, '%PDF-')) return { mime: 'application/pdf', ext: 'pdf', inline: false };
  if (b.length === 0 || (o.maxText !== undefined && b.length > o.maxText)) return null;
  const text = decodeTextBytes(b);
  if (text === null || !cleanText(text)) return null;
  return { mime: 'text/plain', ext: 'txt', inline: false };
}

/** Only PNG: the bubble picture's own check. @param {Uint8Array} bytes */
export function isPng(bytes) { return sniffType(bytes)?.mime === 'image/png'; }
