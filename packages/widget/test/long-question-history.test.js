// A question longer than the server keeps is sent and replayed as the server signed it.
import { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { browserTest, browserSkipReason, launchChromium } from '../../core/test/helpers/browser.js';
import { routeAll, openChat, askTyped, SHOP } from './helpers/harness.js';
import { QUESTION_MAX } from '../../core/src/question-max.js';
import { cutText } from '../../core/src/cut.js';

let browser;
before(async () => { if (!browserSkipReason()) browser = await launchChromium(); });
after(async () => { await browser?.close(); });

browserTest('a question past the longest kept is sent cut, and the history replays the question sent', async () => {
  const bodies = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    await routeAll(context, { ask: (b) => { bodies.push(b); return { answer: 'Yes.', sources: [], sig: 'sig', suggestions: [] }; } });
    const page = await context.newPage();
    await page.goto(SHOP);
    await openChat(page);
    const long = `${'Do you bake rye bread on Sundays? '.repeat(80)}😀 end`;
    await askTyped(page, long);
    await askTyped(page, 'And on Mondays?');
    const sent = cutText(long.trim(), QUESTION_MAX).trim();
    assert.equal(bodies[0].question, sent);
    assert.equal(bodies[1].history[0].question, sent);
  } finally { await context.close(); }
});
