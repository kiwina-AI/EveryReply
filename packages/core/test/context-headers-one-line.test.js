// Every SOURCE and SECTION line of the page content is one line, whatever the page's address,
// slug or headings hold: a field never runs onto the next line of the prompt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { assembleContext } from '../src/answer-context.js';

const breaks = fc.constantFrom('\n', '\r', '\u2028', '\u2029', '\u0085', '\r\n');
const field = fc.tuple(fc.string({ maxLength: 12 }), breaks, fc.string({ maxLength: 12 })).map(([a, b, c]) => `${a}${b}${c}`);
const body = 'Our sourdough loaf is baked every morning at the bakery and sold until it is gone.';

test('property: the header lines of every block hold no line break', () => {
  fc.assert(fc.property(field, field, field, (label, doc, header) => {
    const ctx = assembleContext(
      [{ doc, header, text: body }],
      [{ url: 'https://www.bakery.example/menu', label, text: `# ${header}\n\n${body}` }],
    );
    const lines = ctx.text.split('\n');
    const sources = lines.filter((l) => l.startsWith('SOURCE: ')).length;
    const sections = lines.filter((l) => l.startsWith('SECTION: ')).length;
    assert.equal(sources, ctx.blocks);
    assert.equal(sections, ctx.blocks);
    for (const l of lines.filter((x) => x.startsWith('SOURCE: ') || x.startsWith('SECTION: '))) {
      assert.ok(!/[\r\u2028\u2029\u0085]/.test(l), JSON.stringify(l));
    }
    const i = lines.findIndex((l) => l.startsWith('SECTION: '));
    assert.ok(i > 0 && lines[i - 1].startsWith('SOURCE: '));
  }), { numRuns: 300 });
});
