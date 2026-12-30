// Hash routing: the screen is the fragment; landingScreen() resolves it.
import { state, update } from '../lib/store.js';
import { landingScreen } from '../lib/landing.js';
import { revealScreen } from '../lib/nav-groups.js';
import { leaveScreen } from '../lib/screen.js';

let onShow = (screen, carried) => {};
// What a navigation hands to the screen it opens (the question an attention row names); taken once, by that screen only.
let carry = null;

/** Installs what showing a screen starts (its loaders). */
export function onScreen(fn) { onShow = fn; }

export function route() {
  const { screen } = landingScreen(new URL(location.href), { signedIn: true });
  update((s) => { if (s.screen && s.screen !== screen) leaveScreen(s, s.screen); s.screen = screen; s.ui.navOpen = false; s.ui.menu = null; revealScreen(s, screen); });
  scrollTo({ top: 0, behavior: 'smooth' });
  const handed = carry && carry.screen === screen ? carry.value : undefined;
  carry = null;
  onShow(screen, handed);
}

/** Navigates to a screen, handing it `value`; re-runs the route when the hash is already that. */
export function go(screen, value) {
  carry = value === undefined ? null : { screen, value };
  if (location.hash === '#' + screen) route();
  else location.hash = screen;
}

export function startRouting() {
  addEventListener('hashchange', route);
  route();
}

export { state };
