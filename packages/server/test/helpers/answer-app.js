// A real server for the visitor routes (ask, upload, pass, suggest): JSON store
// in a temp dir, the shared services with an injected provider fetch that plays
// the model, a fixture page reader in place of fetchPublic, a signed-in
// administrator and a full and a read key. Each test closes what it opens.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { createContext, wireServer } from '../../src/server.js';
import { buildApp } from '../../src/http/app.js';
import { mintSetupToken } from '../../src/auth/setup-token.js';
import * as auth from '../../src/routes/auth.js';
import * as setup from '../../src/routes/setup.js';
import * as keys from '../../src/routes/keys.js';
import * as ask from '../../src/routes/ask.js';
import * as upload from '../../src/routes/upload.js';
import * as suggest from '../../src/routes/suggest.js';
import * as pass from '../../src/routes/pass.js';
import { PAGES, SITE_URL } from '../../../core/test/answer-fixtures.js';

export const LLM_BASE = 'https://llm.example.com/v1';
const PW = 'Correct-Horse-9';

/** The model played over the compat wire: pick, answer or drafts, by the system prompt. */
export function modelFetch(play) {
  const calls = [];
  const f = async (url, init) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), body });
    if (!String(url).startsWith(LLM_BASE)) return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    const system = body.messages[0].content;
    const kind = system.startsWith('Given a visitor') ? 'pick' : system.startsWith('You write the starter FAQ') ? 'draft' : 'answer';
    const out = await play(kind, body);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }),
      { status: 200, headers: { 'content-type': 'application/json' } });
  };
  f.calls = calls;
  f.modelCalls = () => calls.filter((c) => c.url.startsWith(LLM_BASE));
  return f;
}

/** The default play: every page picked, a grounded answer from the contact page. */
export const GROUNDED = (kind) => (kind === 'pick' ? { urls: Object.keys(PAGES), reasoning: '' }
  : kind === 'draft' ? { items: [{ question: 'How do I call?', answer: 'Call 020-7946-0123.', url: `${SITE_URL}/contact` }] }
    : { found: true, source: `${SITE_URL}/contact`, answer: 'Call 020-7946-0123.' });

/**
 * @param {{env?:Record<string,string>, play?:(kind:string, body:any) => any, now?:() => number, site?:object|null}} [o]
 */
export async function answerApp(o = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'er-answer-'));
  const processEnv = {
    NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'info', JSON_STORE_PATH: join(dir, 'store.json'), UPLOAD_DIR: join(dir, 'uploads'),
    LLM_PROVIDER: 'compat', LLM_MODEL: 'stub-model', LLM_BASE_URL: LLM_BASE, SPEND_LIMIT: '0', PUBLIC_URL: 'https://er.example.com',
    ...(o.env ?? {}),
  };
  const quiet = { warn() {}, info() {}, error() {}, debug() {} };
  const lines = [];
  const logStream = new Writable({ write(chunk, _e, cb) { lines.push(String(chunk)); cb(); } });
  const fetchImpl = modelFetch(o.play ?? GROUNDED);
  const reads = [];
  const fetchPublic = {
    fetchPublic: async (url) => {
      reads.push(url);
      if (!PAGES[url]) throw Object.assign(new Error('HTTP 404'), { code: 'HTTP_STATUS', status: 404 });
      return { url, status: 200, text: PAGES[url], contentType: 'text/html' };
    },
    robotsFor: async () => ({ ok: true }), checkRobots: async () => ({ kind: 'none' }), guard: { classifyHost: () => 'public' },
  };
  const ctx = await createContext(processEnv, { logger: quiet, fetchImpl, now: o.now, inject: { fetchPublic } });
  const { store, config } = ctx;
  // o.allRoutes: every route the product registers, not only the answering ones.
  const routeModules = o.allRoutes ? undefined : [auth, setup, keys, ask, upload, suggest, pass].map((mod, i) => ({ name: String(i), mod }));
  const app = await buildApp(ctx, { routeModules, logger: { level: 'info', stream: logStream } });
  const wired = await wireServer(ctx, app);
  const inject = (x) => app.inject(x);
  const out = {
    app, ctx, store, config, dir, inject, fetchImpl, reads, lines, cookie: '', fullKey: '', readKey: '', site: null,
    close: async () => { await wired.close(); await store.close(); await rm(dir, { recursive: true, force: true }); },
  };
  const creds = { email: 'admin@example.com', password: PW };
  const s = await inject({ method: 'POST', url: '/api/setup', payload: { token: await mintSetupToken(store, 60_000), ...creds } });
  out.cookie = String(s.headers['set-cookie'] ?? '').split(';')[0];
  const mk = async (scope) => (await inject({ method: 'POST', url: '/api/keys', headers: { cookie: out.cookie }, payload: { name: scope, scope } })).json().key;
  out.fullKey = await mk('full');
  out.readKey = await mk('read');
  if (o.site !== null) {
    const index = Object.keys(PAGES).map((url) => ({ url, slug: url.endsWith('/') ? 'home' : url.split('/').pop(), title: '' }));
    out.site = (await store.createTenant({ name: 'Bakery', site_url: SITE_URL, site_index: index, site_links: [{ text: 'Order online', url: 'https://order.example.com/bakery' }], ...(o.site ?? {}) })).row;
  }
  return out;
}

/** Credentials as request headers. */
export function as(a, who) {
  if (who === 'session') return { cookie: a.cookie };
  if (who === 'full') return { authorization: `Bearer ${a.fullKey}` };
  if (who === 'read') return { authorization: `Bearer ${a.readKey}` };
  return {};
}

/** Ask a question; the response JSON and status. */
export async function askAs(a, payload, headers = {}, siteId = a.site.id) {
  const r = await a.inject({ method: 'POST', url: `/api/tenants/${siteId}/ask`, headers, payload });
  return { status: r.statusCode, body: r.json(), raw: r.body };
}

/** A multipart body with fields and one or more files. */
export function multipart(fields, files) {
  const boundary = `----er${randomBytes(8).toString('hex')}`;
  const parts = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  for (const f of files) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${f.name}"\r\nContent-Type: ${f.type ?? 'application/octet-stream'}\r\n\r\n`));
    parts.push(Buffer.from(f.bytes));
    parts.push(Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}
