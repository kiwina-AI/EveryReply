// The product's one version and the commit the build came from. The version is
// read from the root manifest; nothing hard-codes it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

export const VERSION = JSON.parse(readFileSync(ROOT + 'package.json', 'utf8')).version;

/** The commit, or null for an unknown or empty value. @param {unknown} v */
const commitOf = (v) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s && s !== 'unknown' ? s : null;
};

/** Commit from the stamp file first, then GIT_SHA; "unknown" or empty in either counts as absent. */
export function readCommit(config, stampPath = ROOT + 'COMMIT') {
  let stamped = null;
  try {
    stamped = readFileSync(stampPath, 'utf8');
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
  return commitOf(stamped) ?? commitOf(config.GIT_SHA);
}
