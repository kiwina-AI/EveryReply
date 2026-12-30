// The restart notice of the AI provider screen says only its heading, the
// owner's sentence and its Restart control: no pair of configurations is drawn.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';
import { t } from '@everyreply/core/src/strings.js';

for (const [what, running] of [['the same provider and model', (p) => ({ provider: p.provider, model: p.model })],
  ['a changed model', (p) => ({ provider: p.provider, model: p.model + '-old' })]]) {
  browserTest(`a pending restart with ${what} reads as its heading, one sentence and the Restart control`, { timeout: 120000 }, async () => {
    const c = await startFixtureConsole({}, (base) => ({
      'GET /api/llm/config': () => { const b = base['GET /api/llm/config'](); return { ...b, pending: true, restartable: true, running: running(b.primary) }; },
    }));
    const browser = await launchChromium();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.goto(`${c.base}/#provider`);
      await page.waitForSelector('#lp-restart', { timeout: 20000 });
      const text = await page.evaluate(() => [...document.querySelectorAll('#lp-restart .lprcopy > *')].map((e) => e.textContent.trim()));
      assert.deepEqual(text, [t('console.ai-provider.restart.heading'), t('console.ai-provider.restart.body')]);
    } finally { await browser.close(); c.close(); }
  });
}
