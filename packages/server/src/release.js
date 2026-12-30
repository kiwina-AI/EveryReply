// The product's one version and the commit the build came from. The version is
// read from the root manifest; nothing hard-codes it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

export const VERSION = JSON.parse(readFileSync(ROOT + 'package.json', 'utf8')).version;

/** Commit from the stamp file first, then GIT_SHA; "unknown" or empty is null. */
export function readCommit(config, stampPath = ROOT + 'COMMIT') {
  let value = null;
  try {
    value = readFileSync(stampPath, 'utf8').trim();
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
    value = config.GIT_SHA;
  }
  return value && value !== 'unknown' ? value : null;
}
