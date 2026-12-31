// The writer of the settings file (ENV_FILE), used by every route that
// writes it. Several names are written in one write, all or nothing; a new file
// is created 0600, an existing one is left readable by its owner alone, a read-only file is refused, and writeAtomic keeps a symlink
// and falls back to an in-place write for a bind-mounted file.
import { readFile, stat } from 'node:fs/promises';
import { ensurePrivateDir } from '../util/private-dir.js';
import { dirname, join } from 'node:path';
import { SETTINGS } from '../../../core/src/config-table.js';
import { parseEnvText, withValues } from './env-file.js';
import { writeAtomic, keepOwnerOnly } from '../util/atomic-write.js';

/**
 * @typedef {{ok:boolean, values?:Map<string,string>, exists?:boolean, code?:'no_file'|'io', error?:string}} ReadResult
 * @typedef {{ok:boolean, code?:'no_file'|'refused'|'io', error?:string}} WriteResult
 */

/** @param {string|null|undefined} path */
function pathOf(path) { return typeof path === 'string' ? path.trim() : ''; }

const STORE_DEFAULT = String(SETTINGS.find((s) => s.name === 'JSON_STORE_PATH')?.def ?? './data/everyreply.json');

/**
 * The settings file of an installation: the one ENV_FILE names, else `.env` beside the
 * JSON store, on the installation's own data. Every installation has one: an operator
 * can always name a provider, a model and a key from the console.
 * @param {{ENV_FILE?:unknown, JSON_STORE_PATH?:unknown}} env
 */
export function settingsFilePath(env) {
  const named = pathOf(typeof env?.ENV_FILE === 'string' ? env.ENV_FILE : '');
  if (named) return named;
  const store = pathOf(typeof env?.JSON_STORE_PATH === 'string' ? env.JSON_STORE_PATH : '') || STORE_DEFAULT;
  return join(dirname(store), '.env');
}

/**
 * Read the settings file. A missing file reads as empty.
 * @param {string|null|undefined} path
 * @returns {Promise<ReadResult>}
 */
export async function readSettingsFile(path) {
  const p = pathOf(path);
  if (!p) return { ok: false, code: 'no_file' };
  try {
    return { ok: true, values: parseEnvText(await readFile(p, 'utf8')), exists: true };
  } catch (err) {
    if (err.code === 'ENOENT') return { ok: true, values: new Map(), exists: false };
    return { ok: false, code: 'io', error: String(err.code ?? 'EIO') }; // unreadable file
  }
}

/**
 * Write every name in one operation, or nothing.
 * @param {string|null|undefined} path
 * @param {Record<string,string>} values
 * @returns {Promise<WriteResult>}
 */
export async function writeSettingsFile(path, values) {
  const p = pathOf(path);
  if (!p) return { ok: false, code: 'no_file' };
  // One read, merge and write at a time per file: two saves at once never lose each other's names.
  const prev = queues.get(p) ?? Promise.resolve();
  const mine = prev.then(() => writeNow(p, values));
  const tail = mine.catch(() => { /* reported to its own caller */ });
  queues.set(p, tail);
  tail.then(() => { if (queues.get(p) === tail) queues.delete(p); });
  return mine;
}

/** @param {string} dir */
async function folderExists(dir) {
  try { await stat(dir); return true; } catch (err) {
    if (err?.code === 'ENOENT') return false;
    throw err; // reported by the write as an i/o failure
  }
}

/** @type {Map<string, Promise<unknown>>} */
const queues = new Map();

/** @param {string} p @param {Record<string,string>} values @returns {Promise<WriteResult>} */
async function writeNow(p, values) {
  let text = '';
  try {
    text = await readFile(p, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') return { ok: false, code: 'io', error: String(err.code ?? 'EIO') }; // unreadable file
  }
  const next = withValues(text, values);
  if (next === null) return { ok: false, code: 'refused' };
  if (next === text) {
    // An unchanged save still leaves the file readable by its owner alone.
    try { await keepOwnerOnly(p); } catch (err) { return { ok: false, code: 'io', error: String(err.code ?? 'EIO') }; }
    return { ok: true };
  }
  try {
    // A missing data folder for the settings file is made as every data folder is: private.
    if (!(await folderExists(dirname(p)))) await ensurePrivateDir(dirname(p));
    await writeAtomic(p, next, { mode: 0o600, refuseReadOnly: true, ownerOnly: true });
  } catch (err) {
    return { ok: false, code: 'io', error: String(err.code ?? 'EIO') }; // read-only, missing directory or disk failure
  }
  return { ok: true };
}

/** The settings file of one installation, at the path settingsFilePath gives. @param {string|null|undefined} path */
export function createSettingsFile(path) {
  const p = pathOf(path);
  return {
    path: p,
    writable: p !== '',
    read: () => readSettingsFile(p),
    /** @param {Record<string,string>} values */
    write: (values) => writeSettingsFile(p, values),
  };
}
