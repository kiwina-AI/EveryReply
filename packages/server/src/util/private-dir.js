// The maker of the folders the product keeps its own data in: made with
// mode 0700, and a folder found already made with a wider mode is made private
// before anything is written into it.
import { mkdir, stat, chmod, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { NEVER_TREES, SHARED_ROOTS, within } from './own-data-dir.js';

/** @param {readonly string[]} paths @returns {Promise<string[]>} every path, and the folder each resolves to */
export async function resolvedToo(paths) {
  const real = await Promise.all(paths.map((p) => realpath(p).catch(() => p))); // a reserved folder this host lacks keeps its written name
  return [...new Set([...paths, ...real])];
}

/** @param {string} dir */
export async function ensurePrivateDir(dir) {
  const made = await mkdir(dir, { recursive: true, mode: 0o700 });
  // The root of the filesystem is never a data folder: its mode is never changed,
  // whatever path or link leads to it.
  if (resolve(dir) === resolve('/') || (await realpath(dir)) === resolve('/')) return;
  // Nor is a system folder or a shared root itself (/etc, /var, /tmp, /home): a folder below one may be.
  const real = await realpath(dir);
  // Each reserved folder is known by its written name and by the folder it resolves to (on macOS /tmp is /private/tmp).
  const trees = await resolvedToo(NEVER_TREES);
  if ([...trees, ...(await resolvedToo(SHARED_ROOTS))].includes(real)) return;
  // A folder found already made inside a system folder (/etc/app, /var/spool/x) is not the product's to change.
  if (made === undefined && trees.some((t) => within(real, t))) return;
  if (((await stat(dir)).mode & 0o077) === 0) return;
  try { await chmod(dir, 0o700); } catch (err) {
    if (err?.code !== 'EPERM') throw err; // another user owns the folder; the files in it are still 0600
  }
}
