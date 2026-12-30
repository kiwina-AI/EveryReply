// A real server for the installation-wide routes: JSON store in a temp dir, the
// services from services/index.js with an injected fetch and exit, a signed-in
// administrator, a full key and a read key. Each test closes what it opens.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext } from '../../src/server.js';
import { buildApp } from '../../src/http/app.js';
import { mintSetupToken } from '../../src/auth/setup-token.js';
import * as auth from '../../src/routes/auth.js';
import * as setup from '../../src/routes/setup.js';
import * as keys from '../../src/routes/keys.js';
import * as limits from '../../src/routes/limits.js';
import * as llm from '../../src/routes/llm.js';
import * as pass from '../../src/routes/pass.js';
import * as system from '../../src/routes/system.js';
import * as turnstile from '../../src/routes/turnstile.js';

/** The route modules this suite owns, found by name in src/routes. */
export const SYSTEM_MODULES = Object.freeze({ limits, llm, pass, system, turnstile });

const quiet = { warn() {}, info() {}, error() {}, debug() {} };
const PW = 'Correct-Horse-9';

export async function tempDir() { return mkdtemp(join(tmpdir(), 'er-system-')); }

/**
 * @param {{dir?:string, env?:Record<string,string>, fetchImpl?:any, exit?:(c:number)=>void, now?:() => number,
 *   before?:(store:any) => Promise<void>, signIn?:boolean}} [o]
 */
export async function systemApp(o = {}) {
  const dir = o.dir ?? await tempDir();
  const ownDir = !o.dir;
  const processEnv = { NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'silent', JSON_STORE_PATH: join(dir, 'store.json'), ...(o.env ?? {}) };
  const ctx = await createContext(processEnv, { logger: quiet, fetchImpl: o.fetchImpl, exit: o.exit, now: o.now, beforeContext: o.before });
  const { store, config } = ctx;
  const r = { changed: ctx.reconciled };
  const routeModules = [auth, setup, keys, ...Object.values(SYSTEM_MODULES)].map((mod, i) => ({ name: String(i), mod }));
  const app = await buildApp(ctx, { routeModules });
  const inject = (x) => app.inject(x);
  const out = { app, ctx, store, config, dir, inject, cookie: '', fullKey: '', readKey: '', reconciled: r.changed,
    close: async () => { await app.close(); await store.close(); if (ownDir) await rm(dir, { recursive: true, force: true }); } };
  if (o.signIn !== false) {
    const creds = { email: 'admin@example.com', password: PW };
    const s = (await store.countAdmins()) > 0
      ? await inject({ method: 'POST', url: '/api/login', payload: creds })
      : await inject({ method: 'POST', url: '/api/setup', payload: { token: await mintSetupToken(store, 60_000), ...creds } });
    out.cookie = String(s.headers['set-cookie'] ?? '').split(';')[0];
    const mk = async (scope) => (await inject({ method: 'POST', url: '/api/keys', headers: { cookie: out.cookie }, payload: { name: scope, scope } })).json().key;
    out.fullKey = await mk('full');
    out.readKey = await mk('read');
  }
  return out;
}

/** Credentials as request headers. */
export function as(app, who) {
  if (who === 'session') return { cookie: app.cookie };
  if (who === 'full') return { authorization: `Bearer ${app.fullKey}` };
  if (who === 'read') return { authorization: `Bearer ${app.readKey}` };
  return {};
}

/** A fetch that answers a fixed JSON body and records each call. */
export function fakeFetch(answer) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init });
    const a = typeof answer === 'function' ? await answer(url, init) : answer;
    if (a instanceof Error) throw a;
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  };
  f.calls = calls;
  return f;
}
