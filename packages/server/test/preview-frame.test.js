// A page shown in the Preview governs nothing in the frame around it: the
// directives a page can carry in a meta element - a refresh, a referrer policy,
// a content policy - are taken out, whatever their spelling or spacing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { sanitisePreview } from '../../../packages/server/src/preview/sanitise.js';

const FRAME = { base: 'https://www.bakery.example/', widgetUrl: 'https://er.kiwina.ai/widget.js?tenant=bakery' };

/** The bakery's page with one meta element in its head. */
const pageWith = (meta) => `<!DOCTYPE html><html><head>${meta}<title>Bakery</title></head><body><h1>Cakes</h1></body></html>`;

/** Directives a page carries that would act on the frame around it. */
const REFUSED = ['refresh', 'referrer', 'content-security-policy'];

test('every directive a page can impose on the frame is taken out', () => {
  fc.assert(fc.property(
    fc.constantFrom(...REFUSED),
    fc.constantFrom('http-equiv', 'HTTP-EQUIV', 'Http-Equiv'),
    fc.constantFrom((v) => v, (v) => v.toUpperCase(), (v) => ` ${v} `),
    fc.constantFrom("default-src 'none'", '0;url=https://elsewhere.example/', 'unsafe-url'),
    (directive, attrName, spell, value) => {
      const html = pageWith(`<meta ${attrName}="${spell(directive)}" content="${value}">`);
      const out = sanitisePreview(html, FRAME);
      assert.ok(typeof out === 'string', 'the page was refused rather than cleaned');
      assert.ok(!new RegExp(directive, 'i').test(out), `a page's ${directive} directive survived into the frame`);
      assert.ok(!out.includes(value), `the ${directive} value survived into the frame`);
    },
  ), { numRuns: 200 });
});

test("a page's referrer policy by name is taken out as well", () => {
  const out = sanitisePreview(pageWith('<meta name="referrer" content="unsafe-url">'), FRAME);
  assert.ok(typeof out === 'string');
  assert.ok(!/referrer/i.test(out), "a page's referrer policy survived into the frame");
});

test('a page keeps the meta elements that govern only itself', () => {
  const out = sanitisePreview(pageWith('<meta name="description" content="Cakes for every birthday"><meta name="viewport" content="width=device-width">'), FRAME);
  assert.ok(typeof out === 'string');
  assert.match(out, /Cakes for every birthday/, 'an ordinary meta element is kept');
  assert.match(out, /width=device-width/, 'the viewport is kept');
});

test('the assistant the frame adds is still in the page', () => {
  const out = sanitisePreview(pageWith('<meta http-equiv="content-security-policy" content="script-src \'none\'">'), FRAME);
  assert.ok(typeof out === 'string');
  assert.ok(out.includes(FRAME.widgetUrl), 'the frame adds the assistant to the page');
});
