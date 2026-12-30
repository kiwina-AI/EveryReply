// A switch shows the state the readout gives, and a save the server refuses
// leaves the switch as the server has it. A recorded fault is on the screen
// whenever the readout holds one. The subjects are every switch the console
// draws, found by opening every screen the router lists.
import assert from 'node:assert/strict';
import { browserTest, launchChromium } from '@everyreply/core/test/helpers/browser.js';
import { startFixtureConsole } from './helpers/fixture-console.js';
import { SCREENS } from '../ui/console/lib/landing.js';

// A switch that stores nothing: a filter, a reveal, a search box.
const STORES_NOTHING = /filter|reveal|search|^conv/i;

/** Whether the screen holds a save control, which makes its fields a draft. */
const hasSave = (page) => page.evaluate(() => [...document.querySelectorAll('#content button')]
  .some((el) => /save$|^save/i.test(el.id || '') || /^save\b/i.test((el.textContent || '').trim())));

/** Every switch on the screen: its identity and the state it shows. */
const switches = (page) => page.evaluate(() => [...document.querySelectorAll('#content [role=switch], #content [aria-pressed], #content input[type=checkbox]')]
  .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.disabled; })
  .map((el) => ({
    id: el.id || el.name || '',
    on: el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true'
      || (el.type === 'checkbox' ? el.checked : null),
  })));

// A switch that writes as it is toggled, by screen and identity. A switch found
// on a screen that is not here, and not excluded below, fails the case.
const WRITES_AT_ONCE = { security: ['ts-switch'] };
// Excluded, each for a stated reason.
const EXCLUDED = {
  'chats:convfilter': 'a filter over what is listed, which stores nothing',
  'password:pwreveal': 'a reveal of what is typed, which stores nothing',
  'provider:lp-btoggle': 'a field of a draft form, kept until the form is saved',
  'pages:(none)': 'the exclude-rule rows of a draft form',
  'install:(none)': 'the installation examples, which store nothing',
  'appearance:(none)': 'the appearance pickers, which carry no identity a case can address',
};

browserTest('every switch the console draws is driven here or excluded with a reason', { timeout: 180000 }, async () => {
  const c = await startFixtureConsole({});
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const unaccounted = [];
    let found = 0;
    for (const screen of SCREENS) {
      await page.goto(`${c.base}/#${screen}`);
      await page.waitForSelector('#content', { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(700);
      for (const sw of await switches(page)) {
        found += 1;
        const key = `${screen}:${sw.id || '(none)'}`;
        if (EXCLUDED[key] || (WRITES_AT_ONCE[screen] ?? []).includes(sw.id)) continue;
        unaccounted.push(key);
      }
    }
    assert.ok(found > 5, `${found} switches found`);
    assert.deepEqual([...new Set(unaccounted)], []);
  } finally { await browser.close(); c.close(); }
});

browserTest('a switch that writes as it is toggled goes back to the state the server has when the write is refused', { timeout: 180000 }, async () => {
  const refuse = () => [500, { error: 'The settings file could not be written.' }];
  const c = await startFixtureConsole({}, (base) => Object.fromEntries(
    Object.keys(base).map((k) => [k, /^(POST|PUT|PATCH|DELETE)/.test(k) ? refuse : base[k]]),
  ));
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const kept = [];
    let driven = 0;
    for (const [screen, ids] of Object.entries(WRITES_AT_ONCE)) {
      for (const id of ids) {
        await page.goto(`${c.base}/#${screen}`);
        await page.waitForSelector('#' + id, { timeout: 20000 });
        await page.waitForTimeout(900);
        const before = (await switches(page)).find((x) => x.id === id);
        assert.ok(before, `${screen}: ${id} was not found`);
        driven += 1;
        await page.locator('#' + id).click({ timeout: 5000 });
        await page.waitForTimeout(2000);
        const now = (await switches(page)).find((x) => x.id === id);
        if (!now || now.on !== before.on) kept.push(`${screen}: ${id} reads ${now ? now.on : 'gone'} after a refused change from ${before.on}`);
      }
    }
    assert.ok(driven > 0, 'no switch that writes at once was driven');
    assert.deepEqual(kept, []);
  } finally { await browser.close(); c.close(); }
});

browserTest('a switch follows the readout, and a recorded fault is on the screen whenever the readout holds one', { timeout: 120000 }, async () => {
  const states = [
    { what: 'off', readout: { enabled: false, site_key: '', secret_set: false, fault: null, muted: false } },
    { what: 'on', readout: { enabled: true, site_key: '1x00000000000000000000AA', secret_set: true, fault: null, muted: false } },
    { what: 'on with a recorded fault', readout: { enabled: true, site_key: '1x00000000000000000000AA', secret_set: true, fault: { code: 'invalid-input-secret', at: '2026-12-03T09:00:00.000Z' }, muted: false } },
  ];
  let at = 0;
  const c = await startFixtureConsole({}, () => ({ 'GET /api/turnstile': () => states[at].readout }));
  const browser = await launchChromium();
  try {
    for (; at < states.length; at++) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await context.newPage();
      await page.goto(`${c.base}/#security`);
      await page.waitForSelector('#ts-switch');
      await page.waitForTimeout(900);
      const shown = await page.evaluate(() => ({
        on: document.getElementById('ts-switch')?.getAttribute('aria-checked') === 'true',
        fault: (document.getElementById('ts-fault')?.textContent ?? '').trim(),
        text: (document.getElementById('content')?.innerText ?? '').trim().length,
      }));
      const s = states[at];
      assert.equal(shown.on, s.readout.enabled, `${s.what}: the switch reads ${shown.on} while the readout says ${s.readout.enabled}`);
      assert.ok(shown.text > 0, `${s.what}: the screen painted nothing`);
      if (s.readout.fault) assert.notEqual(shown.fault, '', `${s.what}: the recorded fault is not on the screen`);
      else assert.equal(shown.fault, '', `${s.what}: a fault is shown although the readout holds none`);
      await context.close();
    }
  } finally { await browser.close(); c.close(); }
});
