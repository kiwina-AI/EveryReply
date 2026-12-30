// reset-admin: asks a running server through its local socket, or performs the
// reset on the store itself. A socket is trusted only when it is a socket owned
// by the store's owner; anything unconfirmed refuses. Run as root on a
// file store, the command becomes the store's owner before it creates anything.
import { connect } from 'node:net';
import * as fs from 'node:fs';
import { readConfig } from '../../../core/src/config.js';
import { t } from '../../../core/src/strings.js';
import { loadEnvironment } from '../server.js';
import { addressInForce } from '../config/server-address.js';
import { openStore } from '../store/index.js';
import { adminSocketPath, resetAdministrators } from '../admin-socket.js';
import { ownerOfNearest, dropTo } from '../util/own-data-dir.js';

const ANSWER_MS = 60_000;

/**
 * Decide whether a socket path may be asked. "absent" means no running server.
 * @returns {'absent'|'trusted'|'refused'}
 */
export function vouchForSocket(sockPath, storePath, io = fs) {
  let st;
  try {
    st = io.lstatSync(sockPath);
  } catch (err) {
    if (err?.code === 'ENOENT') return 'absent';
    return 'refused';
  }
  if (!st.isSocket()) return 'refused';
  try {
    return ownerOfNearest(storePath, io).uid === st.uid ? 'trusted' : 'refused';
  } catch (err) {
    return 'refused'; // the owner could not be read: never proceed on a guess
  }
}

/**
 * Send "reset" and read the whole reply.
 * @returns {Promise<{connected:false} | {connected:true, reply:string}>}
 */
export function askSocket(sockPath, timeoutMs = ANSWER_MS) {
  return new Promise((done, fail) => {
    let reply = '';
    let connected = false;
    const sock = connect(sockPath, () => { connected = true; sock.write('reset\n'); });
    sock.setEncoding('utf8');
    sock.setTimeout(timeoutMs, () => sock.destroy(Object.assign(new Error('ETIMEDOUT: ' + sockPath), { code: 'ETIMEDOUT' })));
    sock.on('data', (c) => { reply += c; });
    sock.on('end', () => done({ connected: true, reply }));
    sock.on('error', (/** @type {any} */ err) => {
      if (!connected && (err?.code === 'ECONNREFUSED' || err?.code === 'ENOENT')) done({ connected: false });
      else fail(err);
    });
  });
}

/** Reset on the store itself, as the store's owner when run as root on a file store. */
async function resetDirect(env, config, proc) {
  if (!config.DATABASE_URL && typeof proc.getuid === 'function' && proc.getuid() === 0) {
    dropTo(ownerOfNearest(config.JSON_STORE_PATH), proc);
  }
  const store = await openStore(config);
  try {
    return await resetAdministrators(store, config, addressInForce(env, await store.getSettings()));
  } finally {
    await store.close();
  }
}

/**
 * @param {Record<string, string|undefined>} processEnv
 * @param {{stdout:(s:string)=>void, stderr:(s:string)=>void, proc?:NodeJS.Process}} io
 * @returns {Promise<number>} exit status
 */
export async function runResetAdmin(processEnv, io) {
  const quiet = { warn: () => {} }; // the server reports an unreadable settings file; this command does not
  const env = await loadEnvironment(processEnv, quiet);
  const { config } = readConfig(env);
  const sockPath = adminSocketPath(config.JSON_STORE_PATH);
  try {
    const verdict = vouchForSocket(sockPath, config.JSON_STORE_PATH);
    if (verdict === 'refused') {
      io.stderr(t('cli.reset-admin.error.socket-not-owned', { path: sockPath }) + '\n');
      return 1;
    }
    if (verdict === 'trusted') {
      const r = await askSocket(sockPath);
      if (r.connected) {
        const nl = r.reply.indexOf('\n');
        const head = nl < 0 ? r.reply : r.reply.slice(0, nl);
        const rest = nl < 0 ? '' : r.reply.slice(nl + 1);
        if (head === 'ok') { io.stdout(rest); return 0; }
        io.stderr(rest || r.reply || 'error\n');
        return 1;
      }
    }
    io.stdout(await resetDirect(env, config, io.proc ?? process));
    return 0;
  } catch (err) {
    io.stderr(String(err?.message ?? err) + '\n');
    return 1;
  }
}
