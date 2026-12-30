// One request at a time in a conversation: while a question is awaiting its
// answer the visitor cannot start an upload, and while a file is going up the
// visitor cannot send a question. The widget is driven as a visitor drives it,
// in a browser, against an origin that answers slowly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserTest } from '@everyreply/core/test/helpers/browser.js';
import { launchChromium, routeAll, SHOP, openChat, chat } from '../../../packages/widget/test/helpers/harness.js';

/** The controls of the open conversation. */
function controls(page) {
  const f = chat(page);
  return { input: f.locator('form input[type=text], form textarea'), send: f.locator('form button[type=submit], form .send'), file: f.locator('form input[type=file]') };
}

browserTest('a question awaiting its answer leaves no upload to start', { timeout: 120000 }, async () => {
  const browser = await launchChromium();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    let answer = () => {};
    const held = new Promise((resolve) => { answer = resolve; });
    await routeAll(context, {
      ask: async (_q, route) => {
        await held;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ answer: 'We open at 8 every morning.', sources: [] }) });
      },
    });
    const page = await context.newPage();
    await page.goto(SHOP);
    await openChat(page);
    const ui = controls(page);
    await ui.input.fill('When do you open?');
    await ui.send.click();
    // The answer is still awaited: neither control may start a second request.
    await assert.doesNotReject(ui.send.waitFor({ state: 'attached' }));
    assert.equal(await ui.send.isDisabled(), true, 'a second question could be sent while an answer was awaited');
    assert.equal(await ui.file.isDisabled(), true, 'an upload could be started while an answer was awaited');
    answer();
    await chat(page).locator('.msg.bot').nth(1).waitFor({ timeout: 20000 });
    assert.equal(await ui.file.isDisabled(), false, 'the upload control never came back');
  } finally { await browser.close(); }
});
