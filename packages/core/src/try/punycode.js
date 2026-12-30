// Punycode decoding (RFC 3492) for showing an internationalised host as a
// person writes it. Runtime-neutral; a label that does not decode is kept as is.

const BASE = 36, TMIN = 1, TMAX = 26, SKEW = 38, DAMP = 700, INITIAL_BIAS = 72, INITIAL_N = 128;

/** @param {number} delta @param {number} points @param {boolean} first */
function adapt(delta, points, first) {
  let d = first ? Math.floor(delta / DAMP) : delta >> 1;
  d += Math.floor(d / points);
  let k = 0;
  while (d > ((BASE - TMIN) * TMAX) >> 1) { d = Math.floor(d / (BASE - TMIN)); k += BASE; }
  return k + Math.floor(((BASE - TMIN + 1) * d) / (d + SKEW));
}

/** @param {number} c a character code */
function digitOf(c) {
  if (c >= 48 && c <= 57) return c - 22;
  if (c >= 65 && c <= 90) return c - 65;
  if (c >= 97 && c <= 122) return c - 97;
  return BASE;
}

/**
 * Decode one punycode label body (without "xn--"), or null when it is malformed.
 * @param {string} input
 */
export function decodeLabel(input) {
  const out = [];
  const cut = input.lastIndexOf('-');
  for (let j = 0; j < Math.max(cut, 0); j++) {
    if (input.charCodeAt(j) >= 0x80) return null;
    out.push(input.charCodeAt(j));
  }
  let n = INITIAL_N, bias = INITIAL_BIAS, i = 0;
  for (let pos = cut > 0 ? cut + 1 : 0; pos < input.length;) {
    const old = i;
    for (let w = 1, k = BASE; ; k += BASE) {
      if (pos >= input.length) return null;
      const digit = digitOf(input.charCodeAt(pos++));
      if (digit >= BASE) return null;
      i += digit * w;
      const tk = k <= bias ? TMIN : k >= bias + TMAX ? TMAX : k - bias;
      if (digit < tk) break;
      w *= BASE - tk;
      if (!Number.isSafeInteger(i) || !Number.isSafeInteger(w)) return null;
    }
    bias = adapt(i - old, out.length + 1, old === 0);
    n += Math.floor(i / (out.length + 1));
    i %= out.length + 1;
    if (n > 0x10ffff) return null;
    out.splice(i++, 0, n);
  }
  try { return String.fromCodePoint(...out); } catch { return null; /* not a code point sequence */ }
}

/** A host with every `xn--` label shown in Unicode. @param {string} host */
export function hostToUnicode(host) {
  return String(host).split('.').map((label) => {
    if (!/^xn--/i.test(label)) return label;
    const d = decodeLabel(label.slice(4).toLowerCase());
    return d === null || d === '' ? label : d;
  }).join('.');
}
