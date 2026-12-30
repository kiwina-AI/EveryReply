// A page address the model picks back names that same page.
import { test } from 'node:test';
import assert from 'node:assert/strict';


test('property: a page address picked back names that page, whatever another address decodes to', async () => {
  const { catalogueLines } = await import('../src/answer-context.js');
  const fc = (await import('fast-check')).default;
  const seg = fc.constantFrom('a', '%41', '%2541', '%D7%AA', 'ת', '%20', ' ', 'b');
  fc.assert(fc.property(fc.uniqueArray(fc.array(seg, { minLength: 1, maxLength: 4 }).map((p) => `https://www.bakery.example/${p.join('')}`), { minLength: 1, maxLength: 6 }), (urls) => {
    const { back } = catalogueLines(urls.map((url) => ({ url, title: 't' })));
    for (const u of urls) assert.equal(back.get(u), u);
  }));
});

test('property: every listed line, picked back, names the page the line was made from', async () => {
  const { catalogueLines } = await import('../src/answer-context.js');
  const fc = (await import('fast-check')).default;
  const seg = fc.constantFrom('a', '%41', '%2541', '%20', ' ', 'b', '%D7%AA', 'ת');
  fc.assert(fc.property(fc.uniqueArray(fc.array(seg, { minLength: 1, maxLength: 4 }).map((p) => `https://www.bakery.example/${p.join('')}`), { minLength: 1, maxLength: 6 }), (urls) => {
    const { lines, back } = catalogueLines(urls.map((url) => ({ url, title: 't' })));
    lines.forEach((line, i) => assert.equal(back.get(line.slice(0, line.lastIndexOf(' - '))), urls[i]));
  }));
});

test('property: an address whose decoded form holds a control character, picked back as the line shows it, names its page', async () => {
  const { catalogueLines } = await import('../src/answer-context.js');
  const fc = (await import('fast-check')).default;
  const seg = fc.constantFrom('a', '%0A', '%09', '%0D', '%1B', '%7F', '%C2%85', 'b', '%20');
  fc.assert(fc.property(fc.uniqueArray(fc.array(seg, { minLength: 1, maxLength: 4 }).map((p) => `https://www.bakery.example/${p.join('')}`), { minLength: 1, maxLength: 6 }), (urls) => {
    const { lines, back } = catalogueLines(urls.map((url) => ({ url, title: 't' })));
    lines.forEach((line, i) => {
      const address = line.slice(0, line.lastIndexOf(' - '));
      assert.ok(back.has(address), `${JSON.stringify(address)} names no page`);
      // Two addresses that show alike name the first listed: the real address is listed for the other.
      if (back.get(address) !== urls[i]) assert.equal(address, urls[i]);
    });
  }));
});
