// The origin every link leaving the server is built on: the embed code, the widget script address
// inside the preview and the address of a curated answer's file. The Server Address in force,
// else the request's own scheme and Host; null when the request names no readable host.
import { requestProtocol, requestHost } from './client.js';

/** @param {{publicOrigin?:() => string|null}} ctx @param {any} req @returns {string|null} */
export function outboundOrigin(ctx, req) {
  const configured = typeof ctx.publicOrigin === 'function' ? ctx.publicOrigin() : null;
  if (configured) return configured;
  const host = requestHost(req);
  if (!host) return null;
  try {
    const u = new URL(`${requestProtocol(req)}://${host}`);
    return u.host ? u.origin : null;
  } catch (err) {
    if (err instanceof TypeError) return null;
    throw err;
  }
}
