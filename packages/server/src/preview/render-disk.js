// The most recent accepted render kept on disk, so a deploy does not start the
// Preview cold. The directory is the store's, or a private one under
// the temporary directory that is refused unless it is ours alone.
// Every failure is silent: a missing copy only makes the screen slower.
import { mkdir, lstat, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { writeAtomic } from '../util/atomic-write.js';
import { RENDER_CAP } from '../../../core/src/render.js';

export const HTML_FILE = 'preview-render.html';
export const META_FILE = 'preview-render.json';

/**
 * Where renders are kept.
 * @param {{storePath?:string|null, cwd:string, port:number|string, uid:number, tmp:string}} o
 * @returns {{dir:string, private:boolean}}
 */
export function renderDirOf(o) {
  if (o.storePath) return { dir: dirname(o.storePath), private: false };
  const tag = createHash('sha256').update(`${o.cwd}:${o.port}`).digest('hex').slice(0, 12);
  return { dir: join(o.tmp, `everyreply-preview-${o.uid}-${tag}`), private: true };
}

/**
 * A private directory is usable only when it is a directory (not a link) owned
 * by this user with no group or other permissions.
 * @param {{dir:string, private:boolean}} d @param {number} uid
 */
export async function directoryUsable(d, uid) {
  try {
    if (d.private) {
      try { await mkdir(d.dir, { mode: 0o700 }); } catch (err) {
        if (err.code !== 'EEXIST') return false;
      }
    }
    const st = await lstat(d.dir);
    if (!st.isDirectory()) return false;
    if (!d.private) return true;
    return (uid < 0 || st.uid === uid) && (st.mode & 0o077) === 0;
  } catch (err) {
    if (err && typeof err.code === 'string') return false;
    throw err;
  }
}

/**
 * @param {{dir:string, private:boolean}} d @param {{uid?:number, log?:any}} [o]
 */
export function createRenderDisk(d, o = {}) {
  const uid = o.uid ?? -1;
  const ready = () => directoryUsable(d, uid);

  /** Keep one render: html first, then the record that names it. @param {string} url @param {string} html */
  async function save(url, html) {
    try {
      if (!(await ready())) return false;
      const bytes = Buffer.byteLength(html, 'utf8');
      await writeAtomic(join(d.dir, HTML_FILE), html, { mode: 0o600, forceMode: true });
      await writeAtomic(join(d.dir, META_FILE), JSON.stringify({ url, at: new Date().toISOString(), bytes }), { mode: 0o600, forceMode: true });
      return true;
    } catch (err) {
      o.log?.warn?.({ code: err?.code }, 'preview render not kept on disk');
      return false;
    }
  }

  /** The kept render, or null. @returns {Promise<{url:string, html:string}|null>} */
  async function load() {
    try {
      if (!(await ready())) return null;
      const meta = JSON.parse(await readFile(join(d.dir, META_FILE), 'utf8'));
      if (!meta || typeof meta.url !== 'string' || !/^https?:\/\//.test(meta.url) || !Number.isInteger(meta.bytes)) return null;
      if (meta.bytes <= 0 || meta.bytes > RENDER_CAP) return null;
      const html = await readFile(join(d.dir, HTML_FILE), 'utf8');
      if (Buffer.byteLength(html, 'utf8') !== meta.bytes) return null;
      return { url: meta.url, html };
    } catch (err) {
      if (err instanceof SyntaxError || (err && typeof err.code === 'string')) return null;
      throw err;
    }
  }

  return { dir: d.dir, save, load };
}
