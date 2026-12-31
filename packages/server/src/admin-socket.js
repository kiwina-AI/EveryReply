// The local administrator-reset socket and the one reset routine it shares with
// the reset-admin command. The socket is created with mode 0600 beside the store
// file; a request line other than "reset" gets "error". Failing to listen never
// stops the server.
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { lstatSync, unlinkSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { mintSetupToken } from './auth/setup-token.js';
import { setupBlock } from './auth/setup-block.js';

const MAX_PATH_BYTES = 100;
const MAX_LINE_BYTES = 64;
const IDLE_MS = 10_000;

/** Socket path for a store path (the store file, or the default name with a database). */
export function adminSocketPath(storePath) {
  const abs = resolve(storePath);
  const beside = join(dirname(abs), `.${basename(abs)}.admin.sock`);
  if (Buffer.byteLength(beside) <= MAX_PATH_BYTES) return beside;
  const tag = createHash('sha256').update(abs).digest('hex').slice(0, 16);
  const fallback = join(tmpdir(), `everyreply-${tag}.admin.sock`);
  // A temporary folder with a long path (as on macOS) still leaves a socket address that fits.
  return Buffer.byteLength(fallback) <= MAX_PATH_BYTES ? fallback : `/tmp/er-${tag}.sock`;
}

/**
 * Remove every administrator and the setup token, mint a fresh token (no
 * predecessor) and return the printed block.
 * @param {import('./store/interface.js').Store} store
 * @param {{SETUP_TOKEN_TTL_MS:number, PORT:number}} config
 * @param {string|null} base  the Server Address in force, as an origin
 */
export async function resetAdministrators(store, config, base) {
  await store.deleteAllAdmins();
  await store.deleteSecret('setup_token');
  const token = await mintSetupToken(store, config.SETUP_TOKEN_TTL_MS);
  return setupBlock({ base, port: config.PORT, token, ttlMs: config.SETUP_TOKEN_TTL_MS });
}

/** Remove a leftover socket file; anything that is not a socket is left alone. */
function clearOldSocket(path) {
  try {
    if (lstatSync(path).isSocket()) unlinkSync(path);
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
}

/** Answer one connection: read one line, perform, reply, close. */
function answer(sock, perform) {
  let buf = '';
  sock.setEncoding('utf8');
  sock.setTimeout(IDLE_MS, () => sock.destroy());
  sock.on('error', () => sock.destroy()); // the client went away; nothing is owed to it
  const onData = (chunk) => {
    buf += chunk;
    const nl = buf.indexOf('\n');
    if (nl < 0 && Buffer.byteLength(buf) <= MAX_LINE_BYTES) return;
    sock.off('data', onData);
    const line = (nl < 0 ? '' : buf.slice(0, nl)).replace(/\r$/, '');
    if (line !== 'reset') { sock.end('error\n'); return; }
    perform().then(
      (block) => sock.end('ok\n' + block),
      (err) => sock.end('error\n' + String(err?.message ?? err) + '\n'),
    );
  };
  sock.on('data', onData);
}

/**
 * Listen on the reset socket. Returns {path, close} or null when the socket could
 * not be created (the command then acts on the store directly).
 * @param {{store:any, config:any, publicOrigin:() => string|null}} ctx
 * @param {{log:{warn:Function}}} o
 */
export async function listenAdminSocket(ctx, { log }) {
  const path = adminSocketPath(ctx.config.JSON_STORE_PATH);
  const perform = () => resetAdministrators(ctx.store, ctx.config, ctx.publicOrigin());
  const server = createServer((sock) => answer(sock, perform));
  try {
    clearOldSocket(path);
    // A path socket is bound inside listen() itself: the private mask is held for
    // that call only, never across an await, since the mask is the whole process's.
    const listening = new Promise((ok, fail) => {
      server.once('error', fail);
      server.once('listening', () => { server.off('error', fail); ok(undefined); });
    });
    const mask = process.umask(0o177);
    try { server.listen(path); } finally { process.umask(mask); }
    await listening;
    // A fault of the listening socket is logged; it never takes the server down with it.
    server.on('error', (err) => log.warn({ path, code: /** @type {any} */ (err)?.code }, 'admin socket fault'));
    chmodSync(path, 0o600);
  } catch (err) {
    log.warn({ path, code: err?.code }, 'admin socket not created');
    server.close();
    return null;
  }
  return {
    path,
    server,
    close: () => new Promise((ok) => server.close(() => { clearOldSocket(path); ok(undefined); })),
  };
}
