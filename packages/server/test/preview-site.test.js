// The previewed page as served: the customer's page made inert with the widget,
// the fallback page with the assistant, and the holding page without it.
//.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewApp, SHOP, SHOP_HTML, ticketIn } from './helpers/preview-app.js';

async function sitePage(o = {}, headers = {}) {
  const s = await previewApp(o);
  try {
    const shell = await s.app.inject({ url: `/demo/${s.site}`, headers: { cookie: s.cookie() } });
    const t = ticketIn(shell.body);
    const r = await s.app.inject({ url: `/demo/${s.site}/site?t=${encodeURIComponent(t)}`, headers });
    return { r, s };
  } finally { await s.close(); }
}

const WIDGET = /<script src="http:\/\/localhost[^"]*\/widget\.js\?tenant(=|&#61;)[0-9a-f-]{36}" data-preview="1" async/;

test('the customer page is served inert, with its own base and the widget', async () => {
  const { r } = await sitePage({}, { host: 'localhost:8080' });
  assert.equal(r.statusCode, 200);
  assert.match(r.body, /Handmade ceramics/);
  assert.match(r.body, /<base href="https:\/\/shop\.example\.com\/" target="_blank">/);
  assert.match(r.body, /<a href="\/" tabindex="-1" rel="noopener noreferrer">Home<\/a>/);
  assert.match(r.body, WIDGET, 'the absolute widget address, escaped');
});

test('no stored website address: the fallback page with the assistant', async () => {
  const { r } = await sitePage({ site: { site_url: '' } }, { host: 'localhost:8080' });
  assert.match(r.body, /Preview could not be loaded/);
  assert.match(r.body, /No website address is stored for this assistant yet\./);
  assert.match(r.body, /The assistant below is the one your visitors will meet\./);
  assert.match(r.body, WIDGET);
});

test('a failed fetch: the fallback page with the reason, escaped', async () => {
  const { r } = await sitePage({ site: { site_url: 'https://down.example.com/' } }, { host: 'localhost:8080' });
  assert.match(r.body, /down\.example\.com does not exist in DNS/);
  assert.match(r.body, /&quot;www\.&quot;/, 'quotes in the reason are escaped');
  const missing = await sitePage({ pages: {} }, { host: 'localhost:8080' });
  assert.match(missing.r.body, /Preview could not be loaded/);
});

test('a page built from custom elements is not previewable', async () => {
  const words = 'Handmade mugs, bowls and plates, glazed and fired in our studio. '.repeat(5);
  const page = `<html><body><shop-app><shop-hero>${words}</shop-hero></shop-app><p>x</p></body></html>`;
  const { r } = await sitePage({ pages: { [SHOP]: page } }, { host: 'localhost:8080' });
  assert.match(r.body, /This website uses a technology that cannot be previewed\./);
  assert.match(r.body, /How to set a page renderer/);
  assert.match(r.body, WIDGET, 'the assistant is usable on the fallback page');
});

test('a short page that paints little is served as it is', async () => {
  const { r } = await sitePage({ pages: { [SHOP]: '<html><body><h1>Soon</h1><font-face>x</font-face></body></html>' } }, { host: 'localhost:8080' });
  assert.match(r.body, /<h1>Soon<\/h1>/);
  assert.doesNotMatch(r.body, /cannot be previewed/);
});

test('while a render is running past the wait the holding page has no widget', async () => {
  const thin = '<html><body><x-a></x-a><x-b></x-b><x-c></x-c></body></html>';
  const renderer = { configured: true, render: () => new Promise(() => {}) };
  const { r, s } = await sitePage({ pages: { [SHOP]: thin }, renderer }, { host: 'localhost:8080' });
  assert.match(r.body, /This website is being photographed with the assistant on it\./);
  assert.doesNotMatch(r.body, /<script/);
  assert.match(r.body, /prefers-reduced-motion:reduce/);
  assert.equal(s.ctx.preview.renderState(s.site), 'pending');
});

test('a rendered copy is sanitised exactly like the served page', async () => {
  const thin = '<html><body><x-a></x-a><x-b></x-b><x-c></x-c></body></html>';
  const rendered = SHOP_HTML.replace('</main>', '<img src=x onerror=a()><script>b()</script></main>');
  const renderer = { configured: true, render: async () => rendered };
  const { r } = await sitePage({ pages: { [SHOP]: thin }, renderer }, { host: 'localhost:8080' });
  assert.match(r.body, /Handmade ceramics/);
  assert.doesNotMatch(r.body, /onerror|b\(\)/);
});

test('a website added through the console previews under its own robots mode: a robots.txt refusing everything is not consulted', async () => {
  const { r } = await sitePage({ pages: { [SHOP]: SHOP_HTML, '/robots.txt': 'User-agent: *\nDisallow: /\n' } }, { host: 'localhost:8080' });
  assert.equal(r.statusCode, 200);
  assert.match(r.body, /Handmade ceramics/);
  assert.doesNotMatch(r.body, /robots\.txt/);
});
