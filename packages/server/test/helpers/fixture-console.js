// The console against the fixture routes (ui-fixtures*.test.js), served on
// loopback for browser tests; overrides replace single routes.
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { consoleDocument, consoleStatic } from '../../ui/serve.js';

async function routeSets() {
  const dir = new URL('../', import.meta.url);
  const mods = readdirSync(dir).filter((f) => f.startsWith('ui-fixtures') && f.endsWith('.js'));
  return (await Promise.all(mods.map((f) => import(new URL(f, dir).href).then((m) => m.routes)))).filter((r) => typeof r === 'function');
}

/**
 * @param {Record<string, any>} [variant]
 * @param {Record<string, () => any> | ((base:Record<string, () => any>) => Record<string, () => any>)} [overrides]
 */
export async function startFixtureConsole(variant = {}, overrides = {}) {
  const base = Object.assign({}, ...(await routeSets()).map((r) => r(variant)));
  const routes = { ...base, ...(typeof overrides === 'function' ? overrides(base) : overrides) };
  const server = createServer((req, res) => {
    const path = req.url.split('?')[0];
    if (path === '/' && req.method === 'GET') { const d = consoleDocument(); res.writeHead(200, d.headers).end(d.body); return; }
    const file = consoleStatic(path);
    if (file) { res.writeHead(200, { 'Content-Type': file.type }).end(readFileSync(file.file)); return; }
    const route = routes[`${req.method} ${path}`];
    if (!route) { res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"Not found"}'); return; }
    // A route is given the request's body, read as JSON, and may answer later.
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      let sent = null;
      try { sent = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null; } catch { sent = null; }
      const out = await route(sent);
      const [st, body] = Array.isArray(out) ? out : [200, out];
      res.writeHead(st, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
