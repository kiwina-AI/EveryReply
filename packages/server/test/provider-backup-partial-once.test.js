// A partially configured backup names its state once, under no name: never the
// state twice, and never a provider the readout does not hold as complete.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';
import { t } from '@everyreply/core/src/strings.js';

const card = async (intended, missing) => {
  const c = await startFixtureConsole({}, (base) => ({
    'GET /api/llm': () => ({ ...base['GET /api/llm'](), fallback: null, fallback_incomplete: { intended, missing } }),
  }));
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(`${c.base}/#provider`);
    await page.waitForSelector('#pv-bcard .pstate', { timeout: 20000 });
    return await page.evaluate(() => ({ name: document.querySelector('#pv-bcard .pname')?.textContent ?? null, state: document.querySelector('#pv-bcard .pstate').textContent }));
  } finally { await browser.close(); c.close(); }
};

browserTest('a backup with no provider shows "Partially configured" once', { timeout: 120000 }, async () => {
  const r = await card(null, ['LLM_FALLBACK_PROVIDER']);
  assert.equal(r.state, t('console.provider.backup.name.partial'));
  assert.equal(r.name, null);
});

browserTest('a backup with a provider but no key shows "Partially configured" once', { timeout: 120000 }, async () => {
  const r = await card('openai', ['LLM_FALLBACK_API_KEY']);
  assert.equal(r.name, null);
  assert.equal(r.state, t('console.provider.backup.name.partial'));
});
