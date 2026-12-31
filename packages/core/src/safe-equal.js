// Constant-time comparison of secrets: the work depends only on the longer length.
// An empty secret equals nothing, not even another empty one: an unset secret never matches.
const enc = new TextEncoder();

/** @param {string|null|undefined} a @param {string|null|undefined} b */
export function safeEqual(a, b) {
  const x = enc.encode(typeof a === 'string' ? a : '');
  const y = enc.encode(typeof b === 'string' ? b : '');
  const len = Math.max(x.length, y.length);
  let diff = (x.length ^ y.length) | (x.length === 0 ? 1 : 0);
  for (let i = 0; i < len; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
