// The ownership check for the data folder, used by the container
// entrypoint (run as a script, as root) and by every tool that writes the store.
// Paths are resolved with realpath before any decision; the walk never follows
// a symbolic link and never leaves the folder's filesystem.
import * as fs from 'node:fs';
import { dirname, isAbsolute, resolve, sep, join } from 'node:path';
import { isMain } from '../../../core/src/run-as-main.js';

/** Never handed over: each of these and everything below it, except an empty folder this start created. */
export const NEVER_TREES = ['/app', '/config', '/bin', '/boot', '/dev', '/etc', '/lib', '/proc', '/root', '/sbin', '/sys', '/usr', '/var', '/run'];
/** Never handed over themselves; below them only while empty or created by this start. */
export const SHARED_ROOTS = ['/tmp', '/home', '/mnt', '/media', '/opt', '/srv'];
/** Program folders: not even a folder this start created is handed over below these. */
export const PROGRAM_TREES = ['/app', '/config'];

// The entrypoint's two refusals, word for word as specified.
const NOT_ABSOLUTE = 'JSON_STORE_PATH must be an absolute path (got: {value})';
const ROOT_DIR = 'JSON_STORE_PATH must name a file inside a directory, not the root';

/** @param {string} p @param {string} root */
export function within(p, root) {
  return p === root || p.startsWith(root + sep);
}

/**
 * The data folder named by a store path, or the refusal the entrypoint prints.
 * @param {string} storePath
 * @returns {{ok:true, dir:string} | {ok:false, message:string}}
 */
export function dataDirOf(storePath) {
  if (typeof storePath !== 'string' || !isAbsolute(storePath)) {
    return { ok: false, message: NOT_ABSOLUTE.replace('{value}', () => String(storePath ?? '')) };
  }
  const dir = dirname(storePath);
  if (dir === '/' || dir === '') return { ok: false, message: ROOT_DIR };
  return { ok: true, dir };
}

/** A path with a "." or ".." segment never counts as created by this start. */
export function hasDotSegment(p) {
  return p.split('/').some((s) => s === '.' || s === '..');
}

/**
 * Whether the resolved folder may be handed to the application user.
 * @param {{real:string, created:boolean, empty:boolean}} f
 */
export function mayHandOver({ real, created, empty }) {
  if (PROGRAM_TREES.some((t) => within(real, t))) return false;
  if (created && empty) return true;
  if (real === '/') return false;
  if (NEVER_TREES.some((t) => within(real, t))) return false;
  if (SHARED_ROOTS.includes(real)) return false;
  if (SHARED_ROOTS.some((t) => within(real, t))) return empty;
  return true;
}

/**
 * Every entry below root (root included) on root's filesystem, without following
 * symbolic links. Yields [path, lstat].
 * @param {string} root
 * @param {{lstatSync:Function, readdirSync:Function}} io
 */
/** The result of a read, or null when the entry it reads no longer exists. @template T @param {() => T} read */
function gone(read) {
  try { return read(); } catch (err) {
    if (/** @type {any} */ (err)?.code === 'ENOENT') return null;
    throw err;
  }
}

export function* walkSameDevice(root, io = fs) {
  const top = io.lstatSync(root);
  const stack = [[root, top]];
  while (stack.length) {
    const [p, st] = stack.pop();
    yield [p, st];
    if (!st.isDirectory() || st.dev !== top.dev) continue;
    // An entry removed between the listing and its reading is no longer below root: it is passed over.
    const names = gone(() => io.readdirSync(p)) ?? [];
    for (const name of names) {
      const child = join(p, name);
      const cst = gone(() => io.lstatSync(child));
      if (!cst || cst.dev !== top.dev) continue;
      stack.push([child, cst]);
    }
  }
}

/** Entries below root (root included) not owned by uid:gid. */
export function foreignEntries(root, uid, gid, io = fs) {
  const out = [];
  for (const [p, st] of walkSameDevice(root, io)) {
    // A file with another name elsewhere (a hard link) is never handed over: its other name may lie outside the folder.
    if (typeof st.isFile === 'function' && st.isFile() && st.nlink > 1) continue;
    if (st.uid !== uid || st.gid !== gid) out.push(p);
  }
  return out;
}

/**
 * Prepare the data folder for the application user. Returns what was decided.
 * @param {string} storePath
 * @param {{uid:number, gid:number}} owner
 * @param {any} [io]  node:fs, or a stand-in for tests
 */
export function prepareDataDir(storePath, owner, io = fs) {
  const named = dataDirOf(storePath);
  if ('message' in named) return { ok: false, message: named.message };
  const created = !io.existsSync(named.dir) && !hasDotSegment(named.dir);
  io.mkdirSync(named.dir, { recursive: true });
  const real = io.realpathSync(named.dir);
  const empty = io.readdirSync(real).length === 0;
  if (!mayHandOver({ real, created, empty })) return { ok: true, real, handed: false, changed: 0 };
  const foreign = foreignEntries(real, owner.uid, owner.gid, io);
  for (const p of foreign) io.lchownSync(p, owner.uid, owner.gid);
  io.chmodSync(real, 0o700);
  return { ok: true, real, handed: true, changed: foreign.length };
}

/**
 * Owner of the path itself or of its nearest existing ancestor, after realpath.
 * An unreadable owner throws; callers refuse rather than guess.
 * @param {string} path
 */
export function ownerOfNearest(path, io = fs) {
  let p = resolve(path);
  for (;;) {
    try {
      const real = io.realpathSync(p);
      const st = io.statSync(real);
      return { uid: st.uid, gid: st.gid, path: real };
    } catch (err) {
      if (err?.code !== 'ENOENT' || p === dirname(p)) throw err;
      p = dirname(p);
    }
  }
}

/**
 * A tool running as root becomes the store's owner before creating anything, so
 * every file and folder it makes, on success or failure, belongs to that owner.
 * @param {{uid:number, gid:number}} owner
 * @param {NodeJS.Process} [proc]
 */
export function dropTo(owner, proc = process) {
  if (typeof proc.getuid !== 'function' || proc.getuid() !== 0 || owner.uid === 0) return false;
  proc.setgroups([owner.gid]);
  proc.setgid(owner.gid);
  proc.setuid(owner.uid);
  return true;
}

/** Entrypoint use: node own-data-dir.js <store path> <uid> <gid>. */
function main(argv) {
  const [storePath, uid, gid] = argv;
  // Only digits name an owner: an empty or blank argument is never read as 0, the superuser.
  const id = (v) => (typeof v === 'string' && /^\d{1,10}$/.test(v) ? Number(v) : NaN);
  const owner = { uid: id(uid), gid: id(gid) };
  if (!Number.isInteger(owner.uid) || !Number.isInteger(owner.gid)) throw new Error('own-data-dir: uid and gid are required');
  const r = prepareDataDir(storePath, owner);
  if (!r.ok) {
    process.stderr.write(r.message + '\n');
    process.exitCode = 1;
  }
}

if (isMain(import.meta.url)) main(process.argv.slice(2));
