// The single-use setup token. Only hashes are stored, as {hash, expires, prev?}.
// Validation does the same two verifications in every state, at most two at once.
import { nowMs } from '../util/clock.js';
import { randomBytes } from 'node:crypto';
import { hashKeySecret, verifyRecord, dummyKeyRecord } from './hash.js';
import { limitConcurrent } from '../util/limit.js';

const SHAPE = /^[A-Za-z0-9_-]{43}$/;
const run = limitConcurrent(2);

function readRecord(text) {
  try {
    const r = JSON.parse(text ?? 'null');
    return r && typeof r === 'object' && typeof r.hash === 'string' && Number.isFinite(r.expires) ? r : null;
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}

/** Mint a token at start; an unexpired current token survives as prev. */
export async function mintSetupToken(store, ttlMs, now = nowMs()) {
  const token = randomBytes(32).toString('base64url');
  const old = readRecord(await store.getSecret('setup_token'));
  const rec = { hash: await hashKeySecret(token), expires: now + ttlMs };
  if (old && old.expires > now) rec.prev = { hash: old.hash, expires: old.expires };
  await store.setSecret('setup_token', JSON.stringify(rec));
  return token;
}

/**
 * "valid" or "not valid", with equal work whatever the state.
 * @returns {Promise<null | {secret:string, expires:number}>} the claim for store.claimSetup
 */
export async function validateSetupToken(store, presented, now = nowMs()) {
  if (typeof presented !== 'string' || !SHAPE.test(presented)) return null;
  return run(async () => {
    // Once an administrator exists, setup is closed: no link is worth the work of checking.
    if ((await store.countAdmins()) > 0) return null;
    const text = await store.getSecret('setup_token');
    const rec = readRecord(text);
    const dummy = await dummyKeyRecord();
    const cur = rec && rec.expires > now ? rec.hash : dummy;
    const prev = rec?.prev && Number.isFinite(rec.prev.expires) && rec.prev.expires > now && typeof rec.prev.hash === 'string' ? rec.prev.hash : dummy;
    const [a, b] = [await verifyRecord(presented, cur), await verifyRecord(presented, prev)];
    if (!rec || (await store.countAdmins()) > 0) return null;
    if (a && cur !== dummy) return { secret: text, expires: rec.expires };
    if (b && prev !== dummy) return { secret: text, expires: rec.prev.expires };
    return null;
  });
}
