// Password and key hashing. Records carry their own scheme and parameters, and a
// malformed or out-of-bounds record simply does not verify. Failures cost the
// same work as successes through dummy records.
import { scrypt, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { limitConcurrent } from '../util/limit.js';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => (/^[A-Za-z0-9_-]+$/.test(s) ? Buffer.from(s, 'base64url') : null);
const scryptRun = limitConcurrent(2);

function scryptAsync(pw, salt, len, N, r, p) {
  return scryptRun(() => new Promise((res, rej) =>
    scrypt(pw, salt, len, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 }, (e, k) => (e ? rej(e) : res(k)))));
}

// Key checks share the crypto thread pool with everything else: at most four run at once, like scrypt's two.
const pbkdf2Run = limitConcurrent(4);

function pbkdf2Async(secret, salt, iter, len) {
  return pbkdf2Run(() => new Promise((res, rej) => pbkdf2(secret, salt, iter, len, 'sha256', (e, k) => (e ? rej(e) : res(k)))));
}

/** @param {string} pw */
export async function hashPassword(pw) {
  const salt = randomBytes(16);
  const h = await scryptAsync(pw, salt, 64, 65536, 8, 1);
  return ['scrypt', 65536, 8, 1, b64u(salt), b64u(h)].join('$');
}

/** @param {string} secret */
export async function hashKeySecret(secret) {
  const salt = randomBytes(16);
  const h = await pbkdf2Async(secret, salt, 100000, 32);
  return ['pbkdf2', 100000, b64u(salt), b64u(h)].join('$');
}

const inRange = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
/** A stored hash never asks for more than 256 MiB of memory (128 x N x r): four times what the product writes. */
const MAX_N_TIMES_R = 2 * 1024 * 1024;
const num = (x) => (/^\d{1,8}$/.test(x) ? Number(x) : NaN);

/** Verify a secret against a scrypt or pbkdf2 record. Never throws on bad input. */
export async function verifyRecord(secret, record) {
  if (typeof record !== 'string' || typeof secret !== 'string' || record.length > 1024) return false;
  const f = record.split('$');
  try {
    if (f[0] === 'scrypt' && f.length === 6) {
      const [N, r, p] = f.slice(1, 4).map(num);
      const salt = fromB64u(f[4]), want = fromB64u(f[5]);
      if (!salt || !want || !inRange(N, 2, 1048576) || (N & (N - 1)) !== 0 || !inRange(r, 1, 32) || N * r > MAX_N_TIMES_R
        || !inRange(p, 1, 16) || !inRange(want.length, 16, 128)) return false;
      return timingSafeEqual(await scryptAsync(secret, salt, want.length, N, r, p), want);
    }
    if (f[0] === 'pbkdf2' && f.length === 4) {
      const iter = num(f[1]);
      const salt = fromB64u(f[2]), want = fromB64u(f[3]);
      if (!salt || !want || !inRange(iter, 1, 100000) || !inRange(want.length, 16, 128)) return false;
      return timingSafeEqual(await pbkdf2Async(secret, salt, iter, want.length), want);
    }
  } catch (err) {
    // Parameters the crypto library refuses (memory bound) mean "does not verify".
    if (err instanceof RangeError || String(err?.code ?? '').startsWith('ERR_CRYPTO')) return false;
    throw err;
  }
  return false;
}

let dummyPassword = null;
let dummyKey = null;
/** A record of the same cost as a real password, verified for unknown accounts. */
export async function dummyPasswordRecord() { return (dummyPassword ??= await hashPassword(b64u(randomBytes(24)))); }
/** A record of the same cost as a real key, verified for unknown or revoked keys. */
export async function dummyKeyRecord() { return (dummyKey ??= await hashKeySecret(b64u(randomBytes(24)))); }
