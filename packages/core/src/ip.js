// IP address parsing shared by every runtime. A value that does not parse is
// null, never a guess. IPv4 carried inside IPv6 is unwrapped to IPv4.

/** @typedef {{v:4|6, b:number[]}} Ip */

/** Strict dotted-quad IPv4 (decimal only). @returns {number[]|null} */
function parse4(s) {
  const parts = s.split('.');
  if (parts.length !== 4) return null;
  const out = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    if (p.length > 1 && p[0] === '0') return null;
    const n = Number(p);
    if (n > 255) return null;
    out.push(n);
  }
  return out;
}

/** @returns {number[]|null} sixteen bytes */
function parse6(s) {
  if (s.length > 64 || !/^[0-9a-fA-F:.]+$/.test(s)) return null;
  let tail4 = null;
  const lastColon = s.lastIndexOf(':');
  if (s.includes('.')) {
    tail4 = parse4(s.slice(lastColon + 1));
    if (!tail4) return null;
    s = s.slice(0, lastColon + 1) + '0:0';
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const toGroups = (h) => (h === '' ? [] : h.split(':'));
  const head = toGroups(halves[0]);
  const rest = halves.length === 2 ? toGroups(halves[1]) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  const bytes = [];
  for (const g of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
    const n = parseInt(g, 16);
    bytes.push(n >> 8, n & 255);
  }
  if (tail4) bytes.splice(12, 4, ...tail4);
  return bytes;
}

/** IPv4 carried in an IPv6 address: mapped, compatible, translated, NAT64. */
function embedded4(b) {
  const zeros = (from, to) => b.slice(from, to).every((x) => x === 0);
  if (zeros(0, 10) && b[10] === 0xff && b[11] === 0xff) return b.slice(12);
  if (zeros(0, 12) && !(b[12] === 0 && b[13] === 0 && b[14] === 0 && b[15] <= 1)) return b.slice(12);
  if (zeros(0, 8) && b[8] === 0xff && b[9] === 0xff && b[10] === 0 && b[11] === 0) return b.slice(12);
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zeros(4, 12)) return b.slice(12);
  return null;
}

/** @param {unknown} input @returns {Ip|null} */
export function parseIp(input) {
  if (typeof input !== 'string') return null;
  let s = input.trim();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  const pct = s.indexOf('%');
  if (pct >= 0) s = s.slice(0, pct);
  if (s === '') return null;
  const v4 = parse4(s);
  if (v4) return { v: 4, b: v4 };
  const v6 = parse6(s);
  if (!v6) return null;
  const inner = embedded4(v6);
  return inner ? { v: 4, b: inner } : { v: 6, b: v6 };
}

/** @param {Ip} ip */
export function formatIp(ip) {
  if (ip.v === 4) return ip.b.join('.');
  const g = [];
  for (let i = 0; i < 16; i += 2) g.push(((ip.b[i] << 8) | ip.b[i + 1]).toString(16));
  return g.join(':');
}

/**
 * The key every per-visitor counter uses: IPv4 as is; an
 * IPv4 carried in IPv6 becomes that IPv4; other IPv6 is the first four groups
 * plus "::/64"; anything unparseable is kept as given.
 * @param {string|null|undefined} address
 */
export function networkOf(address) {
  const raw = String(address ?? '').trim();
  const ip = parseIp(raw);
  if (!ip) return raw;
  if (ip.v === 4) return ip.b.join('.');
  const g = [];
  for (let i = 0; i < 8; i += 2) g.push(((ip.b[i] << 8) | ip.b[i + 1]).toString(16));
  return `${g.join(':')}::/64`;
}

/** @param {Ip} ip @param {string} cidr */
export function inCidr(ip, cidr) {
  const [base, lenText] = cidr.split('/');
  const net = parseIp(base);
  if (!net) return false;
  if (net.v !== ip.v && !(base.includes(':') && ip.v === 6)) return false;
  const bits = Number(lenText);
  const a = ip.b, n = base.includes(':') ? parse6(base) : net.b;
  if (!n || a.length !== n.length) return false;
  // A range names its length: a bare address or a length out of range is no range.
  if (lenText === undefined || !/^\d{1,3}$/.test(lenText) || bits > n.length * 8) return false;
  for (let i = 0; i < bits; i++) {
    const byte = i >> 3, mask = 0x80 >> (i & 7);
    if ((a[byte] & mask) !== (n[byte] & mask)) return false;
  }
  return true;
}
