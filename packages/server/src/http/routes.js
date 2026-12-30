// The route table. Every route declares who may call it; one hook enforces
// the declaration before any handler runs. Route modules are found by reading the
// routes folder, never from a hand-kept list.
import { readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';

/**
 * @typedef {object} Route
 * @property {'GET'|'HEAD'|'POST'|'PUT'|'PATCH'|'DELETE'} method
 * @property {string} url                 Fastify path pattern
 * @property {'public'|'console'|'auth'} access
 *   public: no credential; console: '/' only, renders sign-in when anonymous;
 *   auth: session or API key.
 * @property {{key:string, code?:string}} [adminOnly]  refusal for API keys (403)
 * @property {object} [schema]            Fastify JSON schema
 * @property {(req:any, reply:any) => any} handler
 * @property {object} [config]            extra Fastify route config; `erTooLarge`
 *   returns the route's own refusal ({status, body}) for a body over its bodyLimit
 * @property {number} [bodyLimit]         largest body read, refused before reading beyond it
 * @property {(req:any, reply:any, payload:any) => any} [preParsing]  runs before the body is read
 */

const ROUTES_DIR = fileURLToPath(new URL('../routes/', import.meta.url));

/** Load every route module under src/routes; each exports `routes(ctx)`. */
export async function loadRouteModules(dir = ROUTES_DIR) {
  const names = (await readdir(dir)).filter((n) => n.endsWith('.js')).sort();
  const mods = [];
  for (const n of names) mods.push({ name: n, mod: await import(pathToFileURL(join(dir, n)).href) });
  return mods;
}

/** A path is eligible for public treatment only without encoding or dot segments. */
export function plainPath(path) {
  if (path.includes('%')) return false;
  return !path.split('/').some((s) => s === '.' || s === '..');
}

export const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
