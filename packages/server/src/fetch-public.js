// The Node side of fetchPublic: name resolution, and a transport that connects
// only to the addresses the guard approved (node:http and node:https with a
// pinned lookup). Under the test runner only loopback can be reached.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import zlib from 'node:zlib';
import { createReader } from '../../core/src/reader.js';
import { ReadError, READ_CODES } from '../../core/src/read-error.js';
import { isLoopback, isLinkLocal, hostLiteral } from '../../core/src/address-kind.js';
import { parseIp } from '../../core/src/ip.js';

/** The files that implement fetchPublic's connections (the only node:http requests). */
export const OUTBOUND_IMPLEMENTATION = Object.freeze(['packages/server/src/fetch-public.js']);

/**
 * Resolve every address of a name (no cache of our own; the guard pins).
 * @param {string} hostname
 * @returns {Promise<string[]>}
 */
export async function nodeResolve(hostname) {
  const list = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return list.map((a) => a.address);
}

/**
 * A lookup for node:net that answers only with the approved addresses for the
 * approved host; any other name is answered by `fallback`, which must refuse
 * non-public addresses. Link-local is refused at connection time too.
 * @param {string} approvedHost @param {string[]} addresses
 * @param {(hostname:string) => Promise<string[]>} fallback
 */
export function pinnedLookup(approvedHost, addresses, fallback) {
  return (hostname, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    const opts = typeof options === 'object' && options !== null ? options : {};
    const answer = hostname === approvedHost ? Promise.resolve(addresses) : fallback(hostname);
    answer.then((list) => {
      if (!list.length || list.some((a) => isLinkLocal(a))) throw new ReadError(READ_CODES.PRIVATE_ADDRESS);
      const entries = list.map((address) => ({ address, family: parseIp(address)?.v === 6 || address.includes(':') ? 6 : 4 }));
      const wanted = opts.family === 4 || opts.family === 6 ? entries.filter((e) => e.family === opts.family) : entries;
      if (!wanted.length) throw new ReadError(READ_CODES.PRIVATE_ADDRESS);
      if (opts.all) cb(null, wanted);
      else cb(null, wanted[0].address, wanted[0].family);
    }).catch((err) => cb(err));
  };
}

/** @param {string|string[]|undefined} v */
function headerValue(v) {
  if (v === undefined) return null;
  return Array.isArray(v) ? v.join(', ') : String(v);
}

/** Each wire encoding the Node transport decodes (the reader asks for these in ACCEPT_ENCODING). */
export const WIRE_DECODERS = Object.freeze({
  gzip: () => zlib.createGunzip(),
  'x-gzip': () => zlib.createGunzip(),
  deflate: () => zlib.createInflate(),
  br: () => zlib.createBrotliDecompress(),
});

/**
 * Hand the body on with its wire encoding removed, the way fetch does: the
 * reader then sees decoded bytes and no content-encoding or content-length
 * header (the length is the wire length). An encoding with no decoder is
 * refused; a decoder failing midway is a corrupt body.
 * @param {string|null} encoding @param {import('node:http').IncomingMessage} res
 * @returns {{body:AsyncIterable<Uint8Array>, decoded:boolean}}
 */
export function decodedBody(encoding, res) {
  const names = String(encoding ?? '').split(',').map((e) => e.trim().toLowerCase()).filter((e) => e && e !== 'identity');
  if (names.length === 0) return { body: res, decoded: false };
  if (names.length > 1 || !Object.hasOwn(WIRE_DECODERS, names[0])) {
    throw new ReadError(READ_CODES.UNSUPPORTED_ENCODING, { detail: 'unsupported content encoding' });
  }
  const decoder = WIRE_DECODERS[names[0]]();
  // A failure of the connection itself is reported as that failure, as it is for an uncompressed body;
  // only what the decoder itself refuses is a corrupt body.
  /** @type {Error|null} */
  let transport = null;
  res.on('error', (err) => { transport = err; decoder.destroy(err); });
  // An empty body sent with an encoding is an empty body, not a corrupt one.
  let wire = 0;
  res.on('data', (c) => { wire += c.length; });
  res.pipe(decoder);
  const body = (async function* () {
    try {
      for await (const c of decoder) yield c;
    } catch (err) {
      if (err instanceof ReadError || err?.name === 'AbortError') throw err;
      if (transport) throw transport;
      if (wire === 0) return;
      throw new ReadError(READ_CODES.CORRUPT_BODY, { detail: 'corrupt compressed body' });
    } finally {
      decoder.destroy();
      res.destroy();
    }
  })();
  return { body, decoded: true };
}

/**
 * The Node transport: one GET, no redirects followed, connected only to the
 * addresses given.
 * @param {{underTest?:boolean, connectAddresses:(hostname:string) => Promise<string[]>}} o @returns {import('@everyreply/core/src/reader.js').Transport}
 */
export function nodeTransport({ underTest = false, connectAddresses }) {
  return ({ url, headers, addresses, signal }) => {
    const u = new URL(url);
    if (underTest && !addresses.every((a) => isLoopback(a))) {
      return Promise.reject(new ReadError(READ_CODES.NETWORK_REFUSED_UNDER_TEST, { url }));
    }
    const host = u.hostname.startsWith('[') ? u.hostname.slice(1, -1) : u.hostname;
    const literal = hostLiteral(u.hostname);
    const mod = u.protocol === 'https:' ? https : http;
    return new Promise((resolve, reject) => {
      const req = mod.request({
        protocol: u.protocol,
        hostname: literal ? addresses[0] : host,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method: 'GET',
        headers: { ...headers, host: u.host },
        agent: false,
        signal,
        lookup: pinnedLookup(host, addresses, connectAddresses),
        ...(u.protocol === 'https:' && !literal ? { servername: host } : {}),
      }, (res) => {
        let wire;
        try { wire = decodedBody(headerValue(res.headers['content-encoding']), res); } catch (err) { res.destroy(); reject(err); return; }
        resolve({
          status: res.statusCode ?? 0,
          statusText: res.statusMessage ?? '',
          headers: {
            get: (name) => {
              const n = String(name).toLowerCase();
              return wire.decoded && (n === 'content-encoding' || n === 'content-length') ? null : headerValue(res.headers[n]);
            },
          },
          body: wire.body,
          discard: () => res.destroy(),
        });
      });
      req.on('error', reject);
      req.end();
    });
  };
}

/**
 * Create the product's fetchPublic for Node. A transport may be injected (a
 * test), and a layer may wrap it (an optional package's own outbound path, installed at
 * boot); the guard judges every hop before either runs.
 * @param {{config:Record<string, any>, siteKind?:(host:string) => any, classifyUnknown?:(host:string) => Promise<unknown>,
 *   transport?:import('@everyreply/core/src/reader.js').Transport, resolve?:(h:string) => Promise<string[]>,
 *   layer?:(direct:import('@everyreply/core/src/reader.js').Transport) => import('@everyreply/core/src/reader.js').Transport}} o
 */
export function createFetchPublic({ config, siteKind, classifyUnknown, transport, resolve = nodeResolve, layer }) {
  let reader;
  const connectAddresses = (hostname) => reader.guard.connectAddresses(hostname);
  const direct = transport ?? nodeTransport({ underTest: Boolean(config.NODE_TEST_CONTEXT), connectAddresses });
  reader = createReader({ transport: layer ? layer(direct) : direct, resolve, siteKind, classifyUnknown, config });
  return reader;
}
