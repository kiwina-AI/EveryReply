// The phone navigation drawer behaves as the modal window it is announced as:
// opening it moves the focus inside and holds the page still; Tab and
// Shift+Tab wrap inside it; Escape, the scrim, its close control, any
// navigation and leaving the drawer width close it; closing returns the focus
// to the control that held it before.
import { state, update, onChange } from '../lib/store.js';
import { focusQuietly } from '../lib/focus.js';

const DRAWER = '(max-width:840px)';
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let wasOpen = false;
let before = /** @type {HTMLElement|null} */ (null);

const close = () => update((s) => { s.ui.navOpen = false; });

/** The drawer's focusable controls a person can see, in order. */
function focusables() {
  const nav = document.getElementById('sidebar');
  if (!nav) return [];
  return [...nav.querySelectorAll(FOCUSABLE)].filter((el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
}

/** Runs after each render: acts on the drawer opening or closing. */
function follow(s) {
  const open = !!s.ui.navOpen;
  if (open === wasOpen) return;
  wasOpen = open;
  if (open) {
    before = /** @type {HTMLElement|null} */ (document.activeElement);
    requestAnimationFrame(() => { if (state.ui.navOpen) focusQuietly(focusables()[0]); });
    return;
  }
  const back = before && before.isConnected && before.getClientRects().length ? before : document.getElementById('navtoggle');
  before = null;
  const nav = document.getElementById('sidebar');
  // Navigation moves the focus to the new screen itself; only a focus left in the closed drawer is brought back.
  if (!nav || nav.contains(document.activeElement) || document.activeElement === document.body) requestAnimationFrame(() => focusQuietly(back));
}

function onKey(e) {
  if (!state.ui.navOpen) return;
  if (e.key === 'Escape') { e.preventDefault(); close(); return; }
  if (e.key !== 'Tab') return;
  const list = focusables();
  if (!list.length) return;
  const first = list[0];
  const last = list[list.length - 1];
  const at = document.activeElement;
  if (e.shiftKey && (at === first || !list.includes(/** @type {any} */ (at)))) { e.preventDefault(); focusQuietly(last); }
  else if (!e.shiftKey && (at === last || !list.includes(/** @type {any} */ (at)))) { e.preventDefault(); focusQuietly(first); }
}

/** Installs the drawer's behaviour once, at start-up. */
export function watchDrawer() {
  onChange((s) => queueMicrotask(() => follow(s)));
  document.addEventListener('keydown', onKey);
  matchMedia(DRAWER).addEventListener('change', (m) => { if (!m.matches && state.ui.navOpen) close(); });
}
