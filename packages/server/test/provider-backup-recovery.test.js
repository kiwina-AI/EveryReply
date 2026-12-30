// A recorded failure of the backup provider stops counting once the backup has
// answered after it: the card is not marked as failing and does not carry the
// failure sentence. The subjects are the readouts a recovery can take.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';

const STRINGS = JSON.parse(readFileSync(new URL('../../core/strings.json', import.meta.url), 'utf8'));
const NOT_ANSWERING = STRINGS['console.provider.backup.state.not-answering'];
const ANSWERING = STRINGS['console.provider.backup.state.answering'];
const READY = STRINGS['console.provider.backup.state.ready'];

const BASE = {
  primary: { provider: 'openai', model: 'gpt-4o-mini', provider_set: true, model_set: true, key_set: true, missing: [] },
  fallback: { provider: 'compat', model: 'local-m' }, fallback_incomplete: null, shares_key: false, answers_possible: true,
};
const FAILED_AT = '2026-12-03T09:00:00.000Z';

const STATES = [
  { what: 'a backup failure and nothing since', readout: { ...BASE, last_answer_role: 'primary', last_answer_at: '2026-12-03T08:00:00.000Z',
    last_failure_at: FAILED_AT, last_failure_kind: null, last_backup_failure_kind: 'unreachable' }, failing: true },
  { what: 'a backup failure and a later backup answer', readout: { ...BASE, last_answer_role: 'backup', last_answer_at: '2026-12-03T10:00:00.000Z',
    last_failure_at: FAILED_AT, last_failure_kind: 'unreachable', last_backup_failure_kind: 'unreachable' }, failing: false },
  { what: 'a backup failure and an earlier backup answer', readout: { ...BASE, last_answer_role: 'backup', last_answer_at: '2026-12-03T08:30:00.000Z',
    last_failure_at: FAILED_AT, last_failure_kind: 'unreachable', last_backup_failure_kind: 'unreachable' }, failing: true },
  { what: 'no failure at all', readout: { ...BASE, last_answer_role: 'primary', last_answer_at: '2026-12-03T10:00:00.000Z',
    last_failure_at: null, last_failure_kind: null, last_backup_failure_kind: null }, failing: false },
];

browserTest('a recorded backup failure stops counting once the backup has answered after it', { timeout: 150000 }, async () => {
  let at = 0;
  const c = await startFixtureConsole({}, () => ({ 'GET /api/llm': () => STATES[at].readout }));
  const browser = await launchChromium();
  try {
    for (; at < STATES.length; at++) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await context.newPage();
      await page.goto(`${c.base}/#provider`);
      await page.waitForSelector('#pv-bcard');
      await page.waitForTimeout(1200);
      const card = await page.evaluate(() => {
        const el = document.getElementById('pv-bcard');
        return {
          state: (el.querySelector('.pstate')?.textContent ?? '').trim(),
          bad: Boolean(el.querySelector('.pstate.bad')) || /\bbad\b/.test(el.className),
          hint: (el.querySelector('.hint')?.textContent ?? '').trim(),
        };
      });
      const s = STATES[at];
      if (s.failing) {
        assert.equal(card.state, NOT_ANSWERING, `${s.what}: the card reads ${JSON.stringify(card.state)}`);
        assert.equal(card.bad, true, `${s.what}: the card is not marked as failing`);
        assert.notEqual(card.hint, '', `${s.what}: the card carries no failure sentence`);
      } else {
        assert.notEqual(card.state, NOT_ANSWERING, `${s.what}: the card still reads ${JSON.stringify(card.state)}`);
        assert.ok([ANSWERING, READY].includes(card.state), `${s.what}: the card reads ${JSON.stringify(card.state)}`);
        assert.equal(card.bad, false, `${s.what}: the card is still marked as failing`);
        assert.equal(card.hint, '', `${s.what}: the card still carries ${JSON.stringify(card.hint)}`);
      }
      await context.close();
    }
  } finally { await browser.close(); c.close(); }
});
