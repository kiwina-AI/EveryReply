// The page renderer, the render cache with its states, and the copy on disk.
//.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, mkdir, chmod, symlink, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRenderer, renderCredentials, RENDER_CAP, RENDER_NAV_TIMEOUT_MS } from '../../core/src/render.js';
import { createProviderFetch } from '../../core/src/provider-fetch.js';
import { createRenders, FRESH_MS, FAILED_MS, STATE_MS, MAX_RENDERS } from '../src/preview/renders.js';
import { createRenderDisk, renderDirOf, HTML_FILE, META_FILE } from '../src/preview/render-disk.js';

const CREDS = { CF_ACCOUNT_ID: 'acc0123', CF_API_TOKEN: 'token-x', NODE_TEST_CONTEXT: '1' };
const THIN = '<html><body><x-app></x-app><x-b></x-b><x-c></x-c></body></html>';
const RICH = '<html><body><main>' + '<p>Handmade ceramics, glazed and fired in the studio.</p>'.repeat(10) + '</main></body></html>';

function streamOf(text) {
  return new Response(text).body;
}

test('renderer credentials: account and token, with the backup provider key for Cloudflare', () => {
  assert.equal(renderCredentials({}), null);
  assert.deepEqual(renderCredentials(CREDS), { account: 'acc0123', token: 'token-x' });
  assert.deepEqual(renderCredentials({ CF_BROWSER_ACCOUNT_ID: 'b1', CF_BROWSER_TOKEN: 't1', CF_ACCOUNT_ID: 'a', CF_API_TOKEN: 'b' }), { account: 'b1', token: 't1' });
  assert.deepEqual(renderCredentials({ CF_ACCOUNT_ID: 'a1', LLM_FALLBACK_PROVIDER: 'cloudflare', LLM_FALLBACK_API_KEY: 'k' }), { account: 'a1', token: 'k' });
  assert.equal(renderCredentials({ CF_ACCOUNT_ID: 'a1', LLM_FALLBACK_PROVIDER: 'openai', LLM_FALLBACK_API_KEY: 'k' }), null);
  assert.equal(renderCredentials({ CF_ACCOUNT_ID: '../x', CF_API_TOKEN: 't' }), null, 'an account id that would change the path');
});

test('one attempt through the render purpose, with the freezing script and an hour marker', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ success: true, result: RICH }), { status: 200 }); };
  const r = createRenderer({ config: CREDS, providerFetch: createProviderFetch({ config: CREDS, fetchImpl }), now: () => 7200000 });
  assert.equal(r.configured, true);
  assert.equal(await r.render('https://shop.example.com/'), RICH);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.cloudflare.com/client/v4/accounts/acc0123/browser-rendering/content');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.url, 'https://shop.example.com/');
  assert.deepEqual(body.gotoOptions, { waitUntil: 'networkidle2', timeout: RENDER_NAV_TIMEOUT_MS });
  assert.match(body.addScriptTag[0].content, /^\/\* er-hour 2 \*\//);
  assert.match(body.addScriptTag[0].content, /shadowrootmode/);
  assert.equal(calls[0].init.headers.authorization, 'Bearer token-x');
  const failing = createRenderer({ config: CREDS, now: () => 0, providerFetch: createProviderFetch({ config: CREDS, fetchImpl: async () => { calls.push(1); return new Response('no', { status: 502 }); } }) });
  calls.length = 0;
  await assert.rejects(failing.render('https://shop.example.com/'));
  assert.equal(calls.length, 1, 'a failure is not retried');
});

test('a reply over 8 MiB is refused without being kept', async () => {
  const huge = JSON.stringify({ success: true, result: 'x'.repeat(RENDER_CAP + 10) });
  const r = createRenderer({ config: CREDS, providerFetch: createProviderFetch({ config: CREDS, fetchImpl: async () => new Response(streamOf(huge), { status: 200 }) }) });
  await assert.rejects(r.render('https://shop.example.com/'), (err) => err.code === 'TOO_LARGE');
  const ok = createRenderer({ config: CREDS, providerFetch: createProviderFetch({ config: CREDS, fetchImpl: async () => new Response('{"success":true,"result":""}') }) });
  await assert.rejects(ok.render('https://shop.example.com/'), 'an empty render is a failure');
});

test('the render purpose reaches only the Cloudflare rendering endpoint', async () => {
  const pf = createProviderFetch({ config: CREDS, fetchImpl: async () => new Response('{}') });
  await assert.rejects(pf('render', 'https://shop.example.com/x'));
  await assert.rejects(pf('render', 'http://api.cloudflare.com/client/v4/accounts/a/browser-rendering/content'));
  const unconfigured = createRenderer({ config: {}, providerFetch: pf });
  assert.equal(unconfigured.configured, false);
  await assert.rejects(unconfigured.render('https://shop.example.com/'));
});

/** A renderer whose answers the test releases. */
function heldRenderer() {
  const pending = [];
  return {
    configured: true, calls: 0, pending,
    render(url) { this.calls++; return new Promise((resolve, reject) => pending.push({ url, resolve, reject })); },
  };
}

test('with nothing cached the response waits 1.5 s, then the holding page, pending then ready', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 1000;
  const renderer = heldRenderer();
  const r = createRenders({ renderer, now: () => clock });
  const choice = r.choose('s1', 'https://shop.example.com/', THIN);
  await Promise.resolve();
  t.mock.timers.tick(1500);
  assert.deepEqual(await choice, { holding: true });
  assert.equal(r.stateOf('s1'), 'pending');
  const again = r.start('https://shop.example.com/', THIN);
  assert.equal(renderer.calls, 1, 'one render per address; readers share it');
  renderer.pending[0].resolve(RICH);
  await again;
  await Promise.resolve();
  assert.equal(r.stateOf('s1'), 'ready');
  clock += STATE_MS;
  assert.equal(r.stateOf('s1'), 'none', 'states lapse and are pruned on read');
  assert.deepEqual(await r.choose('s1', 'https://shop.example.com/', THIN), { html: RICH, rendered: true });
});

test('a render that finishes inside the wait is served at once; a page that needs none is served as fetched', async () => {
  const renderer = { configured: true, calls: 0, async render() { this.calls++; return RICH; } };
  const r = createRenders({ renderer });
  assert.deepEqual(await r.choose('s1', 'https://a.example.com/', THIN), { html: RICH, rendered: true });
  assert.deepEqual(await r.choose('s1', 'https://b.example.com/', RICH), { html: RICH, rendered: false });
  assert.equal(renderer.calls, 1);
  const off = createRenders({ renderer: { configured: false, render: async () => RICH } });
  assert.deepEqual(await off.choose('s1', 'https://a.example.com/', THIN), { html: THIN, rendered: false });
});

test('fresh, stale and failed entries: a good render is always served, a failure is remembered 60 s', async () => {
  let clock = 0;
  let answer = RICH;
  const renderer = { configured: true, calls: 0, async render() { this.calls++; if (answer === null) throw new Error('down'); return answer; } };
  const r = createRenders({ renderer, now: () => clock });
  await r.choose('s', 'https://a.example.com/', THIN);
  clock += FRESH_MS;
  answer = null;
  assert.deepEqual(await r.choose('s', 'https://a.example.com/', THIN), { html: RICH, rendered: true }, 'stale is still served');
  await new Promise((res) => setImmediate(res));
  assert.equal(renderer.calls, 2, 'and refreshed behind the reader');
  assert.ok(r.freshEntry('https://a.example.com/'), 'a failed refresh counts as fresh for its 60 s');
  await r.choose('s', 'https://a.example.com/', THIN);
  assert.equal(renderer.calls, 2);
  const f = createRenders({ renderer: { configured: true, render: async () => { throw new Error('down'); } }, now: () => clock });
  assert.deepEqual(await f.choose('s', 'https://c.example.com/', THIN), { html: THIN, rendered: false });
  assert.ok(f.freshEntry('https://c.example.com/'));
  clock += FAILED_MS;
  assert.equal(f.freshEntry('https://c.example.com/'), false);
});

test('a render with less than half the served page\'s visible text is a failure', async () => {
  const served = '<html><body>' + '<p>words on the page as served</p>'.repeat(20) + '<x-a></x-a><x-b></x-b><x-c></x-c></body></html>';
  const r = createRenders({ renderer: { configured: true, render: async () => '<html><body><p>short</p></body></html>' } });
  assert.deepEqual(await r.choose('s', 'https://a.example.com/', served), { html: served, rendered: false });
  assert.equal(r.entry('https://a.example.com/').ok, false);
});

test('at most six renders are held; the oldest inserted goes first', async () => {
  const r = createRenders({ renderer: { configured: true, render: async () => RICH } });
  for (let i = 0; i <= MAX_RENDERS; i++) await r.start(`https://s${i}.example.com/`, THIN);
  assert.equal(r.entry('https://s0.example.com/'), null);
  assert.ok(r.entry(`https://s${MAX_RENDERS}.example.com/`));
});

test('the private directory is named per user and installation and refused unless it is ours alone', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'er-render-'));
  try {
    const uid = process.getuid();
    const d = renderDirOf({ storePath: null, cwd: '/srv/app', port: 8080, uid, tmp });
    assert.match(d.dir, new RegExp(`everyreply-preview-${uid}-[0-9a-f]{12}$`));
    assert.notEqual(renderDirOf({ storePath: null, cwd: '/srv/app', port: 8081, uid, tmp }).dir, d.dir);
    assert.deepEqual(renderDirOf({ storePath: '/data/store.json', cwd: '/x', port: 1, uid, tmp }), { dir: '/data', private: false });
    const disk = createRenderDisk(d, { uid });
    assert.equal(await disk.save('https://shop.example.com/', RICH), true);
    assert.equal((await stat(d.dir)).mode & 0o777, 0o700);
    for (const f of [HTML_FILE, META_FILE]) assert.equal((await stat(join(d.dir, f))).mode & 0o777, 0o600, f);
    assert.deepEqual(await disk.load(), { url: 'https://shop.example.com/', html: RICH });
    await chmod(d.dir, 0o755);
    assert.equal(await disk.load(), null, 'group or other permissions: refused');
    assert.equal(await disk.save('https://shop.example.com/', RICH), false);
    const linked = { dir: join(tmp, 'linked'), private: true };
    await mkdir(join(tmp, 'real'), { mode: 0o700 });
    await symlink(join(tmp, 'real'), linked.dir);
    assert.equal(await createRenderDisk(linked, { uid }).save('https://a.example.com/', RICH), false, 'a link is refused');
    const other = createRenderDisk(d, { uid: uid + 1 });
    await chmod(d.dir, 0o700);
    assert.equal(await other.load(), null, 'another owner is refused');
  } finally { await rm(tmp, { recursive: true, force: true }); }
});

test('the kept render comes back as stale after a restart and is served while a refresh starts', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'er-render-'));
  try {
    const d = { dir: tmp, private: false };
    const first = createRenders({ renderer: { configured: true, render: async () => RICH }, disk: createRenderDisk(d) });
    await first.start('https://shop.example.com/', THIN);
    await first.settled();
    assert.ok(JSON.parse(await readFile(join(tmp, META_FILE), 'utf8')).at);
    let calls = 0;
    const second = createRenders({ renderer: { configured: true, render: async () => { calls++; return RICH; } }, disk: createRenderDisk(d) });
    assert.equal(await second.load(), true);
    assert.deepEqual(await second.choose('s', 'https://shop.example.com/', THIN), { html: RICH, rendered: true });
    for (const end = Date.now() + 2000; calls === 0 && Date.now() < end;) await new Promise((res) => setTimeout(res, 5));
    assert.equal(calls, 1, 'a refresh started behind the first reader');
    for (const end = Date.now() + 2000; second.freshEntry('https://shop.example.com/') === false && Date.now() < end;) await new Promise((res) => setTimeout(res, 5));
    await second.settled();
    await writeFile(join(tmp, META_FILE), '{not json');
    assert.equal(await createRenders({ renderer: { configured: false }, disk: createRenderDisk(d) }).load(), false, 'an unreadable copy is no error');
  } finally { await rm(tmp, { recursive: true, force: true }); }
});

test('settled() waits for a slow disk write that start() does not await', async () => {
  let saved = false;
  const slow = { save: async () => { await new Promise((r) => setTimeout(r, 120)); saved = true; return true; }, load: async () => null };
  const renders = createRenders({ renderer: { configured: true, render: async () => RICH }, disk: slow });
  await renders.start('https://shop.example.com/', THIN);
  assert.equal(saved, false, 'the write is still running when start() resolves');
  await renders.settled();
  assert.equal(saved, true);
});
