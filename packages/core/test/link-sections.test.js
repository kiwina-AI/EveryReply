// A link a visitor is offered opens at the section of the page it names: a
// "Contact us" link to #contact is offered as https://kiwina.ai/#contact, never
// as the page alone, while the catalogue still keeps one entry per page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { pageModel } from '../src/page-model.js';
import { linkUrl, webUrl } from '../src/scope.js';
import { offerableLinks, linkList } from '../src/answer-context.js';

const HOME = 'https://kiwina.ai/';
const PAGE = `<html><body><nav>
  <a href="#contact">Contact us</a>
  <a href="/#pricing">Pricing</a>
  <a href="https://kiwina.ai/#faq">Questions</a>
  <a href="/">Home</a>
  <a href="#">Top</a>
  <a href="https://user:pw@kiwina.ai/book#form">Book a demo</a>
</nav></body></html>`;

test('a page\'s action link to a section is offered at that section', () => {
  const got = pageModel(PAGE, HOME).actionLinks.map((l) => [l.label, l.url]);
  assert.deepEqual(got.filter(([label]) => ['Contact us', 'Pricing', 'Questions', 'Home', 'Book a demo'].includes(label)).sort(), [
    ['Book a demo', 'https://kiwina.ai/book#form'],
    ['Contact us', 'https://kiwina.ai/#contact'],
    ['Home', 'https://kiwina.ai/'],
    ['Pricing', 'https://kiwina.ai/#pricing'],
    ['Questions', 'https://kiwina.ai/#faq'],
  ]);
});

test('the catalogue still keeps one entry per page, without the section', () => {
  const m = pageModel(PAGE, HOME);
  const listed = [...(m.hrefs ?? []), ...(m.links ?? [])].map((l) => (typeof l === 'string' ? l : l.url ?? l.href));
  assert.ok(listed.length > 0, 'no page listed');
  assert.deepEqual(listed.filter((u) => u.includes('#')), []);
});

test('the model is shown each section link, and a stored site link keeps its section', () => {
  const links = pageModel(PAGE, HOME).actionLinks;
  const stored = [{ url: 'https://kiwina.ai/#team', text: 'Our team' }];
  const offered = offerableLinks(stored, [links], [], HOME).map((l) => l.url);
  for (const u of ['https://kiwina.ai/#team', 'https://kiwina.ai/#contact', 'https://kiwina.ai/#pricing']) assert.ok(offered.includes(u), `${u} not offered: ${JSON.stringify(offered)}`);
  const list = linkList(stored, [links], [], HOME);
  assert.ok(list.urls.includes('https://kiwina.ai/#pricing'), JSON.stringify(list.urls));
  assert.match(list.block, /- Pricing -> https:\/\/kiwina\.ai\/#pricing/);
});

test('property: the link maker is the one maker with the page section kept, and an empty section dropped', () => {
  fc.assert(fc.property(fc.webUrl({ withFragments: true, withQueryParameters: true }), fc.option(fc.stringMatching(/^[a-z]{1,6}$/)), (url, user) => {
    const u = new URL(url);
    if (user) u.username = user;
    const made = webUrl(u.href);
    const link = linkUrl(u.href);
    if (!made) { assert.equal(link, null); return; }
    assert.equal(link.username, '');
    assert.equal(link.password, '');
    const expected = new URL(made.href);
    if (u.hash.length > 1) expected.hash = u.hash;
    assert.equal(link.href, expected.href);
  }), { numRuns: 400 });
  assert.equal(linkUrl('https://kiwina.ai/#')?.href, 'https://kiwina.ai/');
});
