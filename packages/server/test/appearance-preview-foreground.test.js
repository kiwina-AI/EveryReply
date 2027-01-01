// The console's Appearance preview draws the accent's foreground the widget will draw, for every accent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import './helpers/browser-modules.js';
import { onAccent as widgetOn } from '../src/sites/appearance.js';

test('property: the preview foreground is the widget foreground for every readable accent', async () => {
  const { onAccent: previewOn } = await import('../ui/console/screens/appearance-colour.js');
  const hex = fc.integer({ min: 0, max: 0xffffff }).map((n) => '#' + n.toString(16).padStart(6, '0'));
  fc.assert(fc.property(hex, (accent) => {
    const w = widgetOn(accent);
    fc.pre(w !== null);
    assert.equal(previewOn(accent), w, accent);
  }), { numRuns: 2000 });
});

test('the preview header takes its foreground from that rule', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../ui/console/screens/appearance-preview.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ onAccent \} from '\.\/appearance-colour\.js'/);
  assert.doesNotMatch(src, /function onAccent|#0A0F2C/i);
});
