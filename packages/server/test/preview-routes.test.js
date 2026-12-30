// The Preview routes: who may see a preview, the headers
// of each document, the ticket endpoints and the activity rule.
//.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { previewApp, ticketIn } from './helpers/preview-app.js';
import { signToken } from '../src/auth/session.js';

const PATHS = (id) => [`/demo/${id}`, `/demo/${id}/ticket`, `/demo/${id}/ask-ticket`, `/demo/${id}/site`, `/demo/${id}/render-state`];

/** A session cookie whose recorded activity is `ago` seconds old. */
function staleCookie(s, ago) {
  const nowS = Math.floor(Date.now() / 1000);
  return 'er_session=' + signToken(s.ctx.keys.session, { uid: s.admin.id, epoch: 1, act: nowS - ago, exp: nowS + 3600 });
}

async function shellTicket(s) {
  const r = await s.app.inject({ url: `/demo/${s.site}`, headers: { cookie: s.cookie() } });
  return ticketIn(r.body);
}

test('a malformed site id is 400 on every preview route', async () => {
  const s = await previewApp();
  try {
    for (const id of ['bad.id', 'x'.repeat(65), 'a+b']) {
      for (const url of PATHS(id)) {
        const r = await s.app.inject({ url, headers: { cookie: s.cookie() } });
        assert.equal(r.statusCode, 400, url);
        assert.deepEqual(r.json(), { error: 'Bad tenant id' });
      }
    }
  } finally { await s.close(); }
});

test('without a session or ticket nobody sees a preview', async () => {
  const s = await previewApp();
  try {
    for (const url of [`/demo/${s.site}`, `/demo/${s.site}/site`, `/demo/${s.site}/site?t=forged.ticket`]) {
      const doc = await s.app.inject({ url });
      assert.equal(doc.statusCode, 302, url);
      assert.equal(doc.headers.location, '/');
      for (const dest of ['iframe', 'FRAME', 'embed', 'object']) {
        const framed = await s.app.inject({ url, headers: { 'sec-fetch-dest': dest } });
        assert.equal(framed.statusCode, 401, `${url} as ${dest}`);
        assert.equal(framed.body, '');
        assert.match(framed.headers['content-type'], /^text\/plain/);
        assert.equal(framed.headers['content-security-policy'], undefined);
      }
    }
    const bearer = await s.app.inject({ url: `/demo/${s.site}`, headers: { authorization: 'Bearer er_000000000000_' + 'a'.repeat(40), cookie: s.cookie() } });
    assert.equal(bearer.statusCode, 302, 'an API key is judged alone and opens no shell');
    for (const url of [`/demo/${s.site}/render-state`, `/demo/${s.site}/ticket`, `/demo/${s.site}/ask-ticket`]) {
      const r = await s.app.inject({ url });
      assert.equal(r.statusCode, 401, url);
      assert.deepEqual(r.json(), { error: 'Sign in required', code: 'unauthenticated' });
    }
  } finally { await s.close(); }
});

test('/demo/:id answers 404 for a site that does not exist', async () => {
  const s = await previewApp();
  try {
    const r = await s.app.inject({ url: '/demo/no-such-site', headers: { cookie: s.cookie() } });
    assert.equal(r.statusCode, 404);
    assert.deepEqual(r.json(), { error: 'No such site' });
  } finally { await s.close(); }
});

test('the shell sends its policy with the hash of its one inline script', async () => {
  const s = await previewApp();
  try {
    const r = await s.app.inject({ url: `/demo/${s.site}`, headers: { cookie: s.cookie() } });
    assert.equal(r.statusCode, 200);
    const scripts = [...r.body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.equal(scripts.length, 1, 'one inline script');
    assert.equal((r.body.match(/<script/g) ?? []).length, 1, 'and no other script element');
    const hash = createHash('sha256').update(scripts[0]).digest('base64');
    assert.equal(r.headers['content-security-policy'], `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`);
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.match(r.body, /sandbox="allow-scripts allow-popups allow-forms"/);
    assert.match(r.body, /referrerpolicy="no-referrer"/);
    assert.doesNotMatch(r.body, /allow-same-origin|allow-popups-to-escape-sandbox/, '');
    assert.ok(ticketIn(r.body), 'a shell ticket in the script');
    assert.ok(r.body.includes(`/demo/${s.site}/site?t&#61;`), 'and in the frame address');
  } finally { await s.close(); }
});

test('every previewed-page answer carries the sandbox policy and no-referrer', async () => {
  const s = await previewApp({ publicOrigin: () => 'https://er.example.com' });
  try {
    const t = await shellTicket(s);
    for (const headers of [{}, { cookie: s.cookie() }]) {
      const r = await s.app.inject({ url: `/demo/${s.site}/site?t=${encodeURIComponent(t)}`, headers });
      assert.equal(r.statusCode, 200);
      const w = 'https://er.example.com';
      assert.equal(r.headers['content-security-policy'], `sandbox allow-scripts allow-popups allow-forms; default-src 'none'; img-src * data: blob:; style-src * 'unsafe-inline'; font-src * data:; media-src * data: blob:; script-src ${w}; connect-src ${w}; frame-src ${w}; child-src ${w}; form-action 'none'`);
      assert.equal(r.headers['x-frame-options'], 'SAMEORIGIN');
      assert.equal(r.headers['referrer-policy'], 'no-referrer');
      assert.equal(r.headers['cache-control'], 'no-store');
      assert.match(r.body, /<script src="https:\/\/er\.example\.com\/widget\.js\?tenant=[0-9a-f-]{36}" data-preview="1" async/, '');
      // The page's own styles can read every attribute: no ask ticket stands in the page.
      for (const token of r.body.match(/[A-Za-z0-9_.-]{40,}/g) ?? []) assert.equal(await s.ctx.previewTickets.verifyAsk(s.site, token), null, token);
    }
  } finally { await s.close(); }
});

test('an unparseable Host with no Server Address is 400 with an empty body', async () => {
  const s = await previewApp();
  try {
    const t = await shellTicket(s);
    const r = await s.app.inject({ url: `/demo/${s.site}/site?t=${encodeURIComponent(t)}`, headers: { host: 'bad host^' } });
    assert.equal(r.statusCode, 400);
    assert.equal(r.body, '');
  } finally { await s.close(); }
});

test('the ticket endpoints mint for a signed-in administrator only', async () => {
  const s = await previewApp();
  try {
    const t = await s.app.inject({ url: `/demo/${s.site}/ticket`, headers: { cookie: s.cookie() } });
    assert.equal(t.statusCode, 200);
    assert.equal(t.headers['cache-control'], 'no-store');
    assert.ok(await s.ctx.previewTickets.verifyFrame(s.site, t.json().t));
    const pa = await s.app.inject({ url: `/demo/${s.site}/ask-ticket`, headers: { cookie: s.cookie() } });
    assert.equal(pa.statusCode, 200, 'no pa at all: a fresh ticket');
    const held = pa.json().pa;
    const renewed = await s.app.inject({ url: `/demo/${s.site}/ask-ticket?pa=${encodeURIComponent(held)}`, headers: { cookie: s.cookie() } });
    assert.equal(renewed.statusCode, 200);
    assert.ok(await s.ctx.previewTickets.verifyAsk(s.site, renewed.json().pa));
    const otherSite = await s.ctx.previewTickets.mintAsk('site-other', { id: s.admin.id, epoch: 1 });
    for (const bad of [otherSite, 'not.a-ticket', t.json().t]) {
      const r = await s.app.inject({ url: `/demo/${s.site}/ask-ticket?pa=${encodeURIComponent(bad)}`, headers: { cookie: s.cookie() } });
      assert.equal(r.statusCode, 401, bad.slice(0, 20));
    }
    // A second administrator: a migrated store may hold one; the setup link creates only the first.
    const second = { ...s.admin, id: randomUUID(), email: 'second@example.com' };
    const getAdmin = s.store.getAdmin.bind(s.store);
    s.store.getAdmin = async (id) => (id === second.id ? second : getAdmin(id));
    await s.app.inject({ url: `/demo/${s.site}/ticket`, headers: { cookie: s.cookie(second.id, 1), 'x-er-idle': '0' } });
    const theirs = await s.ctx.previewTickets.mintAsk(s.site, { id: second.id, epoch: 1 });
    assert.ok(await s.ctx.previewTickets.verifyAsk(s.site, theirs), 'the second administrator\'s ticket is valid');
    const r = await s.app.inject({ url: `/demo/${s.site}/ask-ticket?pa=${encodeURIComponent(theirs)}`, headers: { cookie: s.cookie() } });
    assert.equal(r.statusCode, 401, 'another administrator\'s ticket');
  } finally { await s.close(); }
});

test('after sign-out the window\'s ticket opens nothing', async () => {
  const s = await previewApp();
  try {
    const cookie = s.cookie();
    const t = await shellTicket(s);
    const ok = await s.app.inject({ url: `/demo/${s.site}/render-state?t=${encodeURIComponent(t)}` });
    assert.deepEqual(ok.json(), { state: 'none' });
    await s.app.inject({ method: 'POST', url: '/api/logout', headers: { cookie } });
    const site = await s.app.inject({ url: `/demo/${s.site}/site?t=${encodeURIComponent(t)}`, headers: { 'sec-fetch-dest': 'iframe' } });
    assert.equal(site.statusCode, 401);
    const state = await s.app.inject({ url: `/demo/${s.site}/render-state?t=${encodeURIComponent(t)}` });
    assert.equal(state.statusCode, 401);
    const ticket = await s.app.inject({ url: `/demo/${s.site}/ticket`, headers: { cookie } });
    assert.equal(ticket.statusCode, 401, 'the watch sees 401 and signs the window out');
  } finally { await s.close(); }
});

test('only a request that reports X-ER-Idle moves activity', async () => {
  const s = await previewApp();
  try {
    const cookie = staleCookie(s, 120);
    const quiet = await s.app.inject({ url: `/demo/${s.site}/ticket`, headers: { cookie } });
    assert.equal(quiet.statusCode, 200);
    assert.equal(quiet.headers['set-cookie'], undefined, 'no header, no activity');
    for (const v of ['', ' ', 'abc', '-5', 'NaN']) {
      const r = await s.app.inject({ url: `/demo/${s.site}/ticket`, headers: { cookie, 'x-er-idle': v } });
      assert.equal(r.headers['set-cookie'], undefined, `X-ER-Idle ${JSON.stringify(v)}`);
    }
    const still = await s.app.inject({ url: `/demo/${s.site}/ticket`, headers: { cookie, 'x-er-idle': '119000' } });
    assert.equal(still.headers['set-cookie'], undefined, 'a reader still for as long as the cookie says is no news');
    const touched = await s.app.inject({ url: `/demo/${s.site}/ticket`, headers: { cookie, 'x-er-idle': '500' } });
    assert.match(String(touched.headers['set-cookie']), /^er_session=/, 'a reader who just touched the window renews');
  } finally { await s.close(); }
});
