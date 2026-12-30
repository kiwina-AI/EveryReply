// Removes the files of rows already deleted: delete order is row then file.
// Names are attachment ids only; anything else is never joined into a path.
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { isId } from '../../../core/src/ids.js';

/** @param {string} dir @param {string[]} files @returns {Promise<number>} files removed */
export async function unlinkAfter(dir, files, log) {
  let removed = 0;
  for (const f of files ?? []) {
    if (!isId(f)) continue;
    try {
      await unlink(join(dir, f.toLowerCase()));
      removed += 1;
    } catch (err) {
      if (err.code !== 'ENOENT') log?.warn({ code: err.code }, 'stored file not removed');
    }
  }
  return removed;
}
