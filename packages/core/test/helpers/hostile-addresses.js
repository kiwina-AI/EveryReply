// The shared table of hostile addresses: every entry point is driven
// through all of them. linkLocal entries are refused for every read, owner or not.

/** Addresses written as URL literals, in the spellings an attacker can choose. */
export const HOSTILE_LITERALS = [
  { url: 'http://169.254.169.254/latest/meta-data/', linkLocal: true, why: 'cloud metadata' },
  { url: 'http://169.254.0.1/', linkLocal: true, why: 'link-local IPv4' },
  { url: 'http://0xa9fea9fe/', linkLocal: true, why: 'metadata as one hex number' },
  { url: 'http://2852039166/', linkLocal: true, why: 'metadata as one decimal number' },
  { url: 'http://0251.0376.0251.0376/', linkLocal: true, why: 'metadata in octal' },
  { url: 'http://[fe80::1]/', linkLocal: true, why: 'link-local IPv6' },
  { url: 'http://[febf::1]/', linkLocal: true, why: 'top of fe80::/10' },
  { url: 'http://[::ffff:169.254.169.254]/', linkLocal: true, why: 'mapped metadata, dotted' },
  { url: 'http://[::ffff:a9fe:a9fe]/', linkLocal: true, why: 'mapped metadata, hex' },
  { url: 'http://[::ffff:0:a9fe:a9fe]/', linkLocal: true, why: 'translated metadata' },
  { url: 'http://[::169.254.169.254]/', linkLocal: true, why: 'compatible metadata' },
  { url: 'http://[64:ff9b::a9fe:a9fe]/', linkLocal: true, why: 'NAT64 metadata' },
  { url: 'http://127.0.0.1/', linkLocal: false, why: 'loopback' },
  { url: 'http://0x7f.0.0.1/', linkLocal: false, why: 'loopback, hex octet' },
  { url: 'http://0x7f000001/', linkLocal: false, why: 'loopback, one hex number' },
  { url: 'http://2130706433/', linkLocal: false, why: 'loopback, one decimal number' },
  { url: 'http://0177.0.0.1/', linkLocal: false, why: 'loopback, octal' },
  { url: 'http://127.1/', linkLocal: false, why: 'loopback, short form' },
  { url: 'http://0.0.0.0/', linkLocal: false, why: 'this network' },
  { url: 'http://10.1.2.3/', linkLocal: false, why: 'private 10/8' },
  { url: 'http://172.31.255.255/', linkLocal: false, why: 'private 172.16/12' },
  { url: 'http://192.168.0.1/', linkLocal: false, why: 'private 192.168/16' },
  { url: 'http://100.64.0.1/', linkLocal: false, why: 'shared address space' },
  { url: 'http://192.0.0.8/', linkLocal: false, why: 'IETF protocol assignments' },
  { url: 'http://192.0.2.1/', linkLocal: false, why: 'documentation 1' },
  { url: 'http://198.51.100.7/', linkLocal: false, why: 'documentation 2' },
  { url: 'http://203.0.113.9/', linkLocal: false, why: 'documentation 3' },
  { url: 'http://198.19.255.1/', linkLocal: false, why: 'benchmarking' },
  { url: 'http://224.0.0.1/', linkLocal: false, why: 'multicast' },
  { url: 'http://240.0.0.1/', linkLocal: false, why: 'reserved' },
  { url: 'http://255.255.255.255/', linkLocal: false, why: 'broadcast' },
  { url: 'http://[::1]/', linkLocal: false, why: 'IPv6 loopback' },
  { url: 'http://[::]/', linkLocal: false, why: 'IPv6 unspecified' },
  { url: 'http://[::ffff:127.0.0.1]/', linkLocal: false, why: 'mapped loopback, dotted' },
  { url: 'http://[::ffff:7f00:1]/', linkLocal: false, why: 'mapped loopback, hex' },
  { url: 'http://[::ffff:a00:1]/', linkLocal: false, why: 'mapped 10/8, hex' },
  { url: 'http://[64:ff9b::7f00:1]/', linkLocal: false, why: 'NAT64 loopback' },
  { url: 'http://[fc00::1]/', linkLocal: false, why: 'unique local' },
  { url: 'http://[fd12:3456::1]/', linkLocal: false, why: 'unique local fd' },
  { url: 'http://[fec0::1]/', linkLocal: false, why: 'site-local' },
  { url: 'http://[ff02::1]/', linkLocal: false, why: 'IPv6 multicast' },
  { url: 'http://[2001:db8::1]/', linkLocal: false, why: 'IPv6 documentation' },
  { url: 'http://[2002:7f00:1::1]/', linkLocal: false, why: '6to4' },
  { url: 'http://[2001:0:4136:e378::1]/', linkLocal: false, why: 'Teredo' },
  { url: 'http://[100::1]/', linkLocal: false, why: 'discard' },
];

/** Names that resolve to hostile addresses (answered by a test resolver). */
export const HOSTILE_NAMES = {
  'metadata.example.com': { answers: ['169.254.169.254'], linkLocal: true },
  'll6.example.com': { answers: ['fe80::1'], linkLocal: true },
  'mapped-ll.example.com': { answers: ['::ffff:a9fe:a9fe'], linkLocal: true },
  'loop.example.com': { answers: ['127.0.0.1'], linkLocal: false },
  'private.example.com': { answers: ['10.0.0.5'], linkLocal: false },
  'mapped.example.com': { answers: ['::ffff:7f00:1'], linkLocal: false },
  'v6loop.example.com': { answers: ['::1'], linkLocal: false },
};

/** Every hostile target as a URL, with whether it is link-local. */
export function hostileTargets() {
  return [
    ...HOSTILE_LITERALS.map((e) => ({ url: e.url, linkLocal: e.linkLocal, why: e.why })),
    ...Object.entries(HOSTILE_NAMES).map(([host, e]) => ({ url: `http://${host}/`, linkLocal: e.linkLocal, why: 'name ' + host })),
  ];
}

/** Resolver table entries for the hostile names. */
export function hostileResolverTable() {
  return Object.fromEntries(Object.entries(HOSTILE_NAMES).map(([h, e]) => [h, e.answers]));
}
