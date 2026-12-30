import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { pageModel } from '../src/page-model.js';
import { proseOf, decodeCfEmail } from '../src/page-text.js';
import { readPage } from '../src/page-read.js';

const URL0 = 'https://www.example.com/dir/page';
const text = (html) => pageModel(html, URL0).text;

test('script, style, noscript, svg, nav, header and aside are removed; footer is kept', () => {
  const t = text('<nav>N</nav><header>H</header><aside>A</aside><script>S</script><style>X</style><noscript>Q</noscript><svg><text>V</text></svg><main>Body</main><footer>Hours 9-5</footer>');
  assert.equal(t, 'Body Hours 9-5');
});

test('headings, list items and line breaks shape the text', () => {
  const t = text('<h1>One</h1><h2>Two</h2><h3>Three</h3><p>a<br>b<br/>c</p><ul><li>x<ul><li>y</li></ul></li></ul><div>d</div><table><tr><td>r1</td></tr><tr><td>r2</td></tr></table>');
  assert.equal(t, '# One\n\n## Two\n\n### Three\na\nb\nc\n\n- x\n- y d\nr1\nr2');
});

test('inert templates are dropped; declarative shadow roots count', () => {
  assert.equal(text('<template><p>inert</p></template><template shadowrootmode="open"><p>shown</p></template>'), 'shown');
});

test('Cloudflare-obfuscated email is decoded; a non-email result becomes a space', () => {
  const key = 0x42;
  const enc = (s) => key.toString(16) + Array.from(new TextEncoder().encode(s), (b) => (b ^ key).toString(16).padStart(2, '0')).join('');
  assert.equal(text(`<p>Mail <a href="/cdn-cgi/l/email-protection" data-cfemail="${enc('info@example.com')}">[email&#160;protected]</a></p>`), 'Mail info@example.com');
  assert.equal(text(`<span data-cfemail="${enc('not an email')}">x</span>`), '');
  assert.equal(decodeCfEmail('zz'), '');
  assert.equal(text('<p>Write to [email&#160;protected] today</p>'), 'Write to today');
});

test('custom-element prose attributes are harvested; code-like values are not', () => {
  const t = text('<x-hero headline="Fresh bread every day" data-sub-title="Open Sundays" icon-label="h2" item-text="/path/x" cta-copy="see {x}"></x-hero>');
  assert.equal(t, 'Fresh bread every day\n\nOpen Sundays');
  assert.equal(proseOf('Line one<br>line two and more'), 'Line one\nline two and more');
  assert.equal(proseOf('ab'), '');
  assert.equal(proseOf('https://www.example.com/a b c'), '');
});

test('entities: named and numeric decoded, nbsp to a space, out-of-range never throws', () => {
  assert.equal(text('<p>a&amp;b&nbsp;c &#65; &#x42; &#x110000; &#xD800; &bogus;</p>'), 'a&b c A B \ufffd \ufffd &bogus;');
});

test('title, language and description are read once', () => {
  const m = pageModel('<html lang="EN-gb"><head><title>  A   title </title><meta name="description" content="About"></head><body><svg><title>icon</title></svg></body></html>', URL0);
  assert.equal(m.title, 'A title');
  assert.equal(m.lang, 'en');
  assert.equal(m.description, 'About');
  assert.equal(pageModel('<html lang="english">', URL0).lang, null);
});

test('discovered links: any element with href but link and base, scripts included, assets and fragments dropped', () => {
  const m = pageModel(`<link href="/style.css"><base href="/b/"><a href="/a#top">A</a><x-nav href="/custom">C</x-nav>
    <a href="mailto:x@example.com">m</a><a href="/doc.PDF">p</a><a href="javascript:void(0)">j</a>
    <script>render('<a href=\\'/from-script?x=1&amp;y=2\\'>x</a>')</script><a href="/a">dup</a>`, URL0);
  assert.deepEqual(m.hrefs, ['https://www.example.com/a', 'https://www.example.com/custom', 'https://www.example.com/from-script?x=1&y=2']);
});

test('action links: labels by text, attribute, icon class and destination; app schemes rewritten', () => {
  const m = pageModel(`<a href="https://wa.me/15550100123"><i class="fab fa-whatsapp"></i></a>
    <a href="waze://?ll=1,2&navigate=yes"><span class="e-fab-waze"></span></a>
    <a href="whatsapp://send?text=hi&phone=+1 (555) 0123">x</a>
    <x-button href="/book" text="Book a table"></x-button>
    <a href="https://maps.app.goo.gl/abc"></a>
    <a href="/menu.pdf">Menu</a><x-img href="/photo.png" title="Photo"></x-img>
    <a href="/long">${'word '.repeat(30)}</a><a href="data:text/html,x">bad</a><a href="/nolabel"></a>`, URL0);
  const by = Object.fromEntries(m.actionLinks.map((l) => [l.url, l.label]));
  assert.equal(by['https://wa.me/15550100123'], 'Message us on WhatsApp');
  assert.equal(by['https://waze.com/ul?ll=1,2&navigate=yes'], 'Navigate with Waze');
  assert.equal(by['https://wa.me/15550123'], 'x');
  assert.equal(by['https://www.example.com/book'], 'Book a table');
  assert.equal(by['https://maps.app.goo.gl/abc'], 'Open in Google Maps');
  assert.equal(by['https://www.example.com/menu.pdf'], 'Menu');
  for (const gone of ['https://www.example.com/photo.png', 'https://www.example.com/long', 'https://www.example.com/nolabel']) assert.equal(by[gone], undefined, gone);
  assert.ok(!m.actionLinks.some((l) => !/^https?:/.test(l.url)));
});

test('the action-link cap applies after ranking and is recorded', () => {
  const filler = Array.from({ length: 500 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join('');
  const m = pageModel(filler + '<a href="/reserve">Reserve a table</a>', URL0);
  assert.equal(m.actionLinks.length, 400);
  assert.equal(m.actionLinks[0].url, 'https://www.example.com/reserve');
  assert.deepEqual(m.truncations, [{ what: 'action-links', kept: 400, total: 501 }]);
});

test('every extractor agrees on the links of a page: the page each action link opens is a discovered or app link', () => {
  fc.assert(fc.property(fc.array(fc.record({
    tag: fc.constantFrom('a', 'x-link', 'div', 'link'), path: fc.constantFrom('/a', '/b', '/c.png', '/d', '#x', 'mailto:x@example.com'),
    label: fc.constantFrom('', 'Contact', 'Menu'),
  }), { maxLength: 30 }), (items) => {
    const html = items.map((i) => `<${i.tag} href="${i.path}" aria-label="${i.label}">${i.label}</${i.tag}>`).join('');
    const m = pageModel(html, URL0);
    const found = new Set(m.hrefs);
    for (const l of m.actionLinks) {
      const page = new URL(l.url);
      page.hash = '';
      if (!page.pathname.endsWith('.png')) assert.ok(found.has(page.href), l.url);
    }
  }));
});

test('rendering is needed for thin text or three counted custom elements; self-closing ones do not count', () => {
  const prose = '<p>' + 'Plenty of readable words here. '.repeat(10) + '</p>';
  assert.equal(pageModel('<p>short</p>', URL0).needsRendering, true);
  assert.equal(pageModel(prose, URL0).needsRendering, false);
  assert.equal(pageModel(prose + '<x-a></x-a><x-b></x-b><x-c></x-c>', URL0).needsRendering, true);
  assert.equal(pageModel(prose + '<x-a/><x-b/><x-c/>', URL0).customElements, 0);
  assert.equal(pageModel(prose + '<font-face></font-face><missing-glyph></missing-glyph><x-a></x-a>', URL0).needsRendering, false);
});

test('a page read keeps rendered HTML only when its text is longer; a renderer failure never fails the page', async () => {
  const read = async (url) => ({ url, status: 200, text: '<p>thin</p>' });
  const r1 = await readPage(URL0, { read, render: async () => '<p>much longer rendered text</p>' });
  assert.equal(r1.rendered, true);
  const r2 = await readPage(URL0, { read, render: async () => { throw new Error('down'); } });
  assert.equal(r2.model.text, 'thin');
  const r3 = await readPage(URL0, { read, render: async () => '<p>x</p>' });
  assert.equal(r3.rendered, false);
});

test('a 2xx page with no readable text is an empty-body failure', async () => {
  const read = async (url) => ({ url, status: 202, text: '<html><script>challenge()</script></html>' });
  await assert.rejects(readPage(URL0, { read }), (e) => e.code === 'EMPTY_BODY' && e.status === 202 && e.empty);
});

test('deep nesting does not overflow the stack', () => {
  const deep = '<div>'.repeat(100000) + 'deep text' + '</div>'.repeat(100000);
  assert.equal(text(deep), 'deep text');
});

test('property: no address a page, a link or a sitemap gives is kept with a user name or password', async () => {
  const { canonicalUrl } = await import('../src/scope.js');
  const cred = fc.tuple(fc.stringMatching(/^[a-z]{1,8}$/), fc.stringMatching(/^[a-zA-Z0-9]{1,12}$/));
  fc.assert(fc.property(cred, fc.stringMatching(/^[a-z]{1,10}$/), ([user, pass], path) => {
    const href = `https://${user}:${pass}@www.bakery.example/${path}`;
    const html = `<html><body><p>Menu</p><a href="${href}">Our ${path}</a><a href="https://${user}@order.example/${path}">Order now</a></body></html>`;
    const m = pageModel(html, 'https://www.bakery.example/');
    const kept = [...(m.links ?? []), ...(m.actionLinks ?? []).map((l) => l.url), canonicalUrl(href, 'https://www.bakery.example/')];
    assert.ok(kept.length >= 3, 'no address was kept');
    for (const u of kept) assert.ok(!/\/\/[^/]*@/.test(String(u)), String(u));
  }), { numRuns: 200 });
});

test('property: end tags that match no admitted element never let the tree grow past the nesting limit', async () => {
  const { limitNesting } = await import('../src/html-depth.js');
  const { parse } = await import('parse5');
  const depthOf = (node, d = 0) => { let m = d; const stack = [[node, d]]; while (stack.length) { const [n, k] = stack.pop(); if (k > m) m = k; for (const c of n.childNodes ?? []) stack.push([c, k + 1]); } return m; };
  fc.assert(fc.property(fc.integer({ min: 20, max: 60 }), fc.integer({ min: 200, max: 600 }), fc.constantFrom('x', 'b', 'q'), (limit, pairs, stray) => {
    const html = `<html><body>${`<i></${stray}>`.repeat(pairs)}${'<span>'.repeat(pairs)}</body></html>`;
    const tree = parse(limitNesting(html, limit));
    assert.ok(depthOf(tree) <= limit + 8, `depth ${depthOf(tree)} with limit ${limit}`);
  }), { numRuns: 30 });
});

test('a page whose only words are its title has no text and asks to be rendered', () => {
  const m = pageModel('<html><head><title>Just a moment...</title></head><body><div id="app"></div></body></html>', 'https://www.bakery.example/');
  assert.equal(m.title, 'Just a moment...');
  assert.equal(m.text, '');
  assert.equal(m.needsRendering, true);
  const chrome = pageModel(`<html><body><nav>${'Menu item '.repeat(40)}</nav><main></main></body></html>`, 'https://www.bakery.example/');
  assert.equal(chrome.text, '');
  assert.equal(chrome.needsRendering, true, 'page chrome alone does not make a page readable');
});

test('a map label names Google only for Google\'s own hosts', async () => {
  const { destinationLabel } = await import('../src/action-links.js');
  const google = destinationLabel(new URL('https://www.google.com/maps/place/x'));
  assert.ok(google, 'Google Maps is not labelled');
  for (const u of ['https://maps.google.com/?q=x', 'https://google.com/maps']) assert.equal(destinationLabel(new URL(u)), google, u);
  for (const u of ['https://google.evil.example/maps', 'https://google.attacker.example/maps/x', 'https://google.com.evil.example/maps']) assert.notEqual(destinationLabel(new URL(u)), google, u);
});

test('the page language and title are read from HTML elements only, never from an SVG or MathML element of the same name', () => {
  for (const host of ['svg', 'math']) {
    const m = pageModel(`<!doctype html><html><head></head><body><${host}><html lang="he"></html><title>Foreign</title></${host}><p>Bread</p></body></html>`, 'https://www.bakery.example/');
    assert.equal(m.lang, null, `${host}: ${m.lang}`);
    assert.notEqual(m.title, 'Foreign');
  }
});
