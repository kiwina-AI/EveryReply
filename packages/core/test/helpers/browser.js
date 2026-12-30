// The browser launcher for tests. A test that needs a browser is declared
// with browserTest: where Playwright's browsers are not installed it is skipped
// with the reason, unless ER_REQUIRE_BROWSERS=1 (the gate), where it must run.
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

// The reference screenshots were captured with Chromium headless shell build 1234.
const REF_SHELL = join(homedir(), '.cache/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell');

function installed() {
  try { return existsSync(REF_SHELL) || existsSync(chromium.executablePath()); } catch (err) {
    if (err instanceof Error) return false;
    throw err;
  }
}

/** Why browser tests cannot run here, or null when they can (or must). */
export function browserSkipReason() {
  if (process.env.ER_REQUIRE_BROWSERS === '1' || installed()) return null;
  return 'Playwright browsers are not installed (npx playwright install chromium)';
}

/** test(), skipped with its reason where no browser is installed. */
export function browserTest(name, ...rest) {
  const reason = browserSkipReason();
  if (!reason) return test(name, ...rest);
  return test(name, { skip: reason }, () => {});
}

/** Chromium, the reference build when it is installed. */
export function launchChromium() {
  return chromium.launch(existsSync(REF_SHELL) ? { executablePath: REF_SHELL } : {});
}
