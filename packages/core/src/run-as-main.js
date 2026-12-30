// Whether a module is the program Node was started with. Both sides are real
// paths: a module started through a symlink, a relative path or a path holding
// characters a URL escapes is still recognised, and still runs.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** @param {string} metaUrl the caller's import.meta.url */
export function isMain(metaUrl) {
  const started = process.argv[1];
  if (!started) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(resolve(started));
  } catch (err) {
    if (err?.code === 'ENOENT') return false; // Node was started with no file (a REPL or -e)
    throw err;
  }
}
