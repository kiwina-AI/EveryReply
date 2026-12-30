// The server's request pipeline around probe routes, booted through createContext
// and wireServer with the JSON store in a temp folder. Each test closes it.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, wireServer } from '../../src/server.js';
import { buildApp } from '../../src/http/app.js';

const quiet = { warn() {}, info() {}, error() {}, debug() {} };

/**
 * @param {{env?:object, routeModules?:any[], now?:() => number, before?:(store:any) => Promise<void>}} [o]
 *   before seeds the store before boot
 */
export async function testApp(o = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'er-pipeline-'));
  const env = { NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'silent', JSON_STORE_PATH: join(dir, 'store.json'), UPLOAD_DIR: join(dir, 'uploads'), ...(o.env ?? {}) };
  const ctx = await createContext(env, { logger: quiet, now: o.now, beforeContext: o.before });
  const app = await buildApp(ctx, { routeModules: o.routeModules });
  const wired = await wireServer(ctx, app);
  return { app, ctx, store: ctx.store, config: ctx.config,
    close: async () => { await wired.close(); await ctx.store.close(); await rm(dir, { recursive: true, force: true }); } };
}
