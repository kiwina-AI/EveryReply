// The AI provider dot follows the Overview rows that explain it: each lesser
// gap shows the dot while its row stands, and a gap whose row the operator
// dismissed shows none, on every screen and from a fresh load. The subjects
// are the three provider row kinds.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';

const LLM = {
  nobackup: { primary: { provider: 'openai', model: 'stub', provider_set: true, model_set: true, key_set: true, missing: [] }, fallback: null },
  llmconfig: { primary: { provider: 'openai', model: 'stub', provider_set: true, model_set: false, key_set: true, missing: ['model'] }, fallback: { provider: 'openai' } },
};

const dismissing = (kind) => (base) => {
  const llmKey = Object.keys(base).find((k) => k === 'GET /api/llm');
  const ovKey = Object.keys(base).find((k) => /^GET .*\/overview$/.test(k));
  const row = { kind, title: kind, detail: kind, level: 'warn', action: '', key: `${kind}:x` };
  return {
    [llmKey]: () => ({ ...base[llmKey](), ...LLM[kind], answers_possible: true }),
    [ovKey]: () => { const o = base[ovKey](); return { ...o, attention: o.attention.filter((r) => r.kind !== kind), dismissed: [row] }; },
  };
};
const standing = (kind) => (base) => ({ 'GET /api/llm': () => ({ ...base['GET /api/llm'](), ...LLM[kind], answers_possible: true }) });

browserTest('the AI provider dot follows whether its Overview row was dismissed', { timeout: 180000 }, async () => {
  const browser = await launchChromium();
  const bad = [];
  try {
    for (const kind of Object.keys(LLM)) {
      for (const [what, over, want] of [['standing', standing(kind), true], ['dismissed', dismissing(kind), false]]) {
        const c = await startFixtureConsole({}, over);
        try {
          for (const screen of ['overview', 'pages', 'provider']) {
            const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
            await page.goto(`${c.base}/#${screen}`);
            await page.waitForSelector('#sidebar [data-screen="provider"]', { timeout: 20000 });
            await page.waitForTimeout(1200);
            const dot = await page.evaluate(() => document.getElementById('navdot-provider')?.className || '');
            if (Boolean(dot) !== want) bad.push(`${kind} ${what} on ${screen}: the dot is ${JSON.stringify(dot)}`);
            await page.close();
          }
        } finally { c.close(); }
      }
    }
  } finally { await browser.close(); }
  assert.deepEqual(bad, []);
});
