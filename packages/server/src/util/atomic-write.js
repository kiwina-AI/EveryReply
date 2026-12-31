// The file writer: a temporary file beside the target, flushed, given
// the target's mode, renamed over it. A symbolic link is written through. When a
// rename is impossible (a single bind-mounted file), the file is rewritten in
// place: new bytes first, then truncation, never truncated before the text lands.
import { open, rename, stat, realpath, unlink, access, constants } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { dirname, basename, join } from 'node:path';

/** A file's permissions for its owner, without those of its group and of others. */
const OWNER_BITS = 0o700;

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
 * @param {{mode?:number, forceMode?:boolean, syncDir?:boolean, refuseReadOnly?:boolean, ownerOnly?:boolean}} [o]
 *   mode: for a new file (default 0600), or always with forceMode; syncDir flushes the rename;
 *   ownerOnly: a file that holds secrets is left readable by its owner alone, whatever mode it had.
 */
export async function writeAtomic(path, data, o = {}) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
  const target = await targetOf(path);
  let mode = o.mode ?? 0o600;
  try {
    const existing = (await stat(target)).mode & 0o777;
    if (!o.forceMode) mode = o.ownerOnly ? existing & OWNER_BITS : existing;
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
    await writeInPlace(target, buf, o.ownerOnly);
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
    await writeInPlace(target, buf, o.ownerOnly);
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

/**
 * A file that holds secrets left readable by its owner alone, without writing it: what an unchanged
 * save of the settings file does. A file another user owns keeps the mode that user gave it.
 * @param {string} path
 */
export async function keepOwnerOnly(path) {
  const target = await targetOf(path);
  let mode;
  try { mode = (await stat(target)).mode & 0o777; } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }
  if ((mode & 0o077) === 0) return;
  const fh = await open(target, 'r');
  try {
    await fh.chmod(mode & OWNER_BITS).catch((err) => { if (err.code !== 'EPERM') throw err; });
  } finally { await fh.close(); }
}

async function writeInPlace(target, buf, ownerOnly = false) {
  const fh = await open(target, 'r+');
  try {
    // A file that holds secrets loses every permission of its group and of others before it is written.
    if (ownerOnly) {
      const mode = (await fh.stat()).mode & 0o777;
      if (mode & 0o077) {
        await fh.chmod(mode & OWNER_BITS).catch((err) => {
          if (err.code !== 'EPERM') throw err; // a file another user owns keeps the mode that user gave it
        });
      }
    }
    await writeAll(fh, buf);
    await fh.truncate(buf.length);
    await fh.sync();
  } finally { await fh.close(); }
}
