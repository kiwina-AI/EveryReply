// Files on disk under UPLOAD_DIR: written whole with mode 0600 in a 0700
// folder, named only by server-minted UUIDs, served with the headers
// stored-file headers, and Content-Disposition built one way.
import { readFile } from 'node:fs/promises';
import { ensurePrivateDir } from '../util/private-dir.js';
import { join } from 'node:path';
import { isId, newId } from '../../../core/src/ids.js';
export { storedFilename } from '../../../core/src/answer-upload.js';
import { writeAtomic } from '../util/atomic-write.js';

/**
 * `<inline|attachment>; filename="<ascii>"; filename*=UTF-8''<encoded>`.
 * @param {'inline'|'attachment'} kind @param {unknown} name
 */
export function contentDisposition(kind, name) {
  // A lone surrogate half (a stored name cut mid-character) is dropped: the header is total over any name.
  const full = String(name ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
  const ascii = full.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '') || 'file';
  const encoded = encodeURIComponent(full || 'file').replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** @param {string} dir */
export async function ensureDir(dir) { await ensurePrivateDir(dir); }

/**
 * Write a new file named by a fresh id. Returns the id.
 * @param {string} dir @param {Uint8Array} bytes
 */
export async function writeUpload(dir, bytes) {
  await ensureDir(dir);
  const id = newId();
  await writeAtomic(join(dir, id), Buffer.from(bytes), { mode: 0o600, forceMode: true });
  return id;
}

/**
 * The bytes of a stored file, or null when the id is not server-minted or the
 * file is missing.
 * @param {string} dir @param {unknown} id
 */
export async function readUpload(dir, id) {
  if (!isId(id)) return null;
  try {
    return await readFile(join(dir, String(id).toLowerCase()));
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'EISDIR') return null;
    throw err;
  }
}

/**
 * Serve an attachment ({id, name, mime, inline}) with the stored-file headers.
 * @param {any} reply @param {Buffer} bytes @param {any} a @param {string} cacheControl
 * @param {(b:Uint8Array) => any} sniff
 */
export function serveAttachment(reply, bytes, a, cacheControl, sniff) {
  const type = sniff(bytes);
  const inline = Boolean(type?.inline);
  reply.header('Content-Type', inline ? type.mime : 'application/octet-stream');
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
  reply.header('Cache-Control', cacheControl);
  reply.header('Content-Disposition', contentDisposition(inline ? 'inline' : 'attachment', a?.name));
  return reply.code(200).send(bytes);
}
