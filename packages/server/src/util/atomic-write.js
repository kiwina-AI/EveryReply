// The file writer: a temporary file beside the target, flushed, given
// the target's mode, renamed over it. A symbolic link is written through. When a
// rename is impossible (a single bind-mounted file), the file is rewritten in
// place: new bytes first, then truncation, never truncated before the text lands.
import { open, rename, stat, realpath, unlink, access, constants } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { dirname, basename, join } from 'node:path';

async function targetOf(path) {
  try { return await realpath(path); } catch (err) {
    if (err.code === 'ENOENT') return path;
    throw err;
  }
}

async function writeAll(fh, buf) {
  let off = 0;
  while (off < buf.length) {
    const { bytesWritten } = await fh.write(buf, off, buf.length - off, off);
    if (bytesWritten <= 0) throw Object.assign(new Error('atomic-write: zero bytes written'), { code: 'EIO' });
    off += bytesWritten;
  }
}

/**
 * @param {string} path
 * @param {string|Buffer} data
 * @param {{mode?:number, forceMode?:boolean, syncDir?:boolean, refuseReadOnly?:boolean}} [o]
 *   mode: for a new file (default 0600), or always with forceMode; syncDir flushes the rename.
 */
export async function writeAtomic(path, data, o = {}) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
  const target = await targetOf(path);
  let mode = o.mode ?? 0o600;
  try {
    const existing = (await stat(target)).mode & 0o777;
    if (!o.forceMode) mode = existing;
    if (o.refuseReadOnly) {
      if ((existing & 0o200) === 0) throw Object.assign(new Error('atomic-write: target is read-only'), { code: 'EACCES' });
      await access(target, constants.W_OK);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const dir = dirname(target);
  const tmp = join(dir, `${basename(target)}.${randomBytes(4).toString('hex')}.tmp`);
  let fh;
  try {
    fh = await open(tmp, 'wx', 0o600);
  } catch (err) {
    // A folder this user cannot write (a single file bind-mounted into a root-owned folder):
    // an existing file it may write is written in place.
    if ((err.code !== 'EACCES' && err.code !== 'EROFS' && err.code !== 'EPERM') || !(await writable(target))) throw err;
    await writeInPlace(target, buf);
    return;
  }
  try {
    try {
      await writeAll(fh, buf);
      await fh.sync();
      await fh.chmod(mode);
    } finally { await fh.close(); }
    await rename(tmp, target);
  } catch (err) {
    await unlink(tmp).catch((e) => { if (e.code !== 'ENOENT') throw e; });
    if (err.code !== 'EBUSY' && err.code !== 'EXDEV' && err.code !== 'EPERM') throw err;
    await writeInPlace(target, buf);
    return;
  }
  if (o.syncDir) await syncDirectory(dir);
}

/** @param {string} target */
async function writable(target) {
  try { await access(target, constants.W_OK); return true; } catch { return false; /* absent or not writable */ }
}

async function syncDirectory(dir) {
  const d = await open(dir, 'r');
  try { await d.sync(); } finally { await d.close(); }
}

async function writeInPlace(target, buf) {
  const fh = await open(target, 'r+');
  try {
    await writeAll(fh, buf);
    await fh.truncate(buf.length);
    await fh.sync();
  } finally { await fh.close(); }
}
