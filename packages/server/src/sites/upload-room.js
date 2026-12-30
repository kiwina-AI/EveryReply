// Whether a visitor's file may be stored: never when the disk would keep less
// than UPLOAD_DISK_RESERVE_PERCENT of its space free, and never when the site's
// stored files would pass UPLOAD_SITE_MAX_BYTES. Chats, settings and the
// database keep the reserved space whatever uploads arrive.
import { statfs } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * @param {{dir:string, siteId:string, size:number, config:Record<string, any>,
 *   store:{uploadBytes:(siteId:string) => Promise<number>}, replaces?:number, statfsOf?:(dir:string) => Promise<{bavail:number|bigint, blocks:number|bigint, bsize:number|bigint}>}} o
 * @returns {Promise<boolean>}
 */
export async function uploadRoom({ dir, siteId, size, config, store, replaces = 0, statfsOf = statfs }) {
  if (!await diskRoom({ dir, size, config, statfsOf })) return false;
  // A file that replaces another is counted against the site once: the one it replaces leaves.
  return (await store.uploadBytes(siteId)) - Math.max(0, replaces) + size <= config.UPLOAD_SITE_MAX_BYTES;
}

/**
 * Whether the disk keeps its reserve after writing size bytes: every file the
 * product writes on request (visitor uploads, curated attachments) asks first.
 * @param {{dir:string, size:number, config:any, statfsOf?:(d:string) => Promise<any>}} o
 */
export async function diskRoom({ dir, size, config, statfsOf = statfs }) {
  // A folder not made yet is measured on the disk that will hold it; a disk that
  // cannot be measured keeps its reserve by refusing the file.
  let fs = null;
  for (let d = dir; fs === null;) {
    try { fs = await statfsOf(d); } catch (err) {
      if (/** @type {any} */ (err)?.code !== 'ENOENT' || dirname(d) === d) return false;
      d = dirname(d);
    }
  }
  const total = Number(fs.blocks) * Number(fs.bsize);
  const free = Number(fs.bavail) * Number(fs.bsize);
  return total > 0 && (free - size) / total >= config.UPLOAD_DISK_RESERVE_PERCENT / 100;
}
