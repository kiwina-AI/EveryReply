// On a touch screen a raised keyboard scrolls the page to the composer and leaves
// only the foot of the transcript in view: while the composer is typed in, the
// conversation sits on the composer, never at a top the visitor cannot see.
import { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { browserTest, browserSkipReason, launchChromium } from '../../core/test/helpers/browser.js';
import { routeAll, openChat, chat, SHOP } from './helpers/harness.js';

let browser;
before(async () => { if (!browserSkipReason()) browser = await launchChromium(); });
after(async () => { await browser?.close(); });

const gap = (page) => chat(page).locator('.log').evaluate((log) => {
  const kids = [...log.children].filter((k) => k.getBoundingClientRect().height > 0);
  const pad = parseFloat(getComputedStyle(log).paddingBottom);
  return Math.round(log.getBoundingClientRect().bottom - pad - kids.at(-1).getBoundingClientRect().bottom);
});

browserTest('typing on a touch screen keeps the conversation on the composer', async () => {
  const context = await browser.newContext({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });
  try {
    await routeAll(context, {});
    const page = await context.newPage();
    await page.goto(SHOP);
    await page.locator('button.bubble').tap();
    await chat(page).locator('.msg.bot').first().waitFor();
    assert.ok(await gap(page) > 40, 'at rest the conversation starts at the top of the transcript');
    await chat(page).locator('.q').tap();
    assert.ok(await gap(page) <= 1, `while typing the conversation ends ${await gap(page)} px above the composer`);
  } finally { await context.close(); }
});

browserTest('a mouse and keyboard leave the transcript at its top while typing', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    await routeAll(context, {});
    const page = await context.newPage();
    await page.goto(SHOP);
    await openChat(page);
    await chat(page).locator('.q').focus();
    assert.ok(await gap(page) > 40);
  } finally { await context.close(); }
});
