// The sidebar group holding the screen in view can be closed; showing a screen
// inside a closed group opens that group, and both states reach browser storage.
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('the group in view closes on its header; showing a screen inside a closed group opens it', async () => {
  const stored = new Map();
  globalThis.localStorage = { setItem: (k, v) => stored.set(k, v), getItem: (k) => stored.get(k) ?? null };
  try {
    const { setGroup, revealScreen } = await import('../ui/console/lib/nav-groups.js');
    const s = { screen: 'site', ui: { groups: {} } };
    setGroup(s, 'website', false);
    assert.equal(s.ui.groups.website, false, 'the group holding the screen in view stays closed');
    assert.equal(stored.get('er.nav.website'), '0');
    revealScreen(s, 'admin-screen-that-does-not-exist');
    assert.equal(s.ui.groups.website, false);
    revealScreen(s, 'chats');
    assert.equal(s.ui.groups.website, true, 'navigating into a closed group opens it');
    assert.equal(stored.get('er.nav.website'), '1');
  } finally { delete globalThis.localStorage; }
});

