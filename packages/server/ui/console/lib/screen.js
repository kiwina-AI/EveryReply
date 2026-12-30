// loadScreen(screen, read): the one loader wrapper. A screen's message is
// state in its single slot: cleared when a read starts, written on failure
// (with a retry after 3000 ms), cleared by a good read.
import { html, nothing } from './lit.js';
import { state } from './store.js';
import { forSite } from './site.js';

/** The screen's state record: data, loading, error, notes per field; saved and seeded belong to autosave. */
export function slot(s, screen) {
  if (!s.screens[screen]) s.screens[screen] = { loading: false, error: '', data: null, notes: {}, draft: {}, seq: 0 };
  return s.screens[screen];
}

/**
 * Forget the messages a screen holds (notes, results, refusals, field errors)
 * when the operator leaves it: a message belongs to the visit that caused it.
 * @param {any} s @param {string} screen
 */
export function leaveScreen(s, screen) {
  const st = s.screens?.[screen];
  if (!st) return;
  st.notes = {};
  if ('result' in st) st.result = null;
  if ('refused' in st) st.refused = null;
  if ('errors' in st) st.errors = {};
  // A secret shown once (a new API key) is never shown again on coming back.
  if ('created' in st) st.created = null;
}

/** @param {string} screen @param {(scope: any) => Promise<any>} read */
export async function loadScreen(screen, read, { quiet = false } = {}) {
  const scope = forSite();
  let seq = 0;
  scope.paint((s) => { const st = slot(s, screen); seq = ++st.seq; if (!quiet) st.loading = true; });
  try {
    const data = await read(scope);
    scope.paint((s) => {
      const st = slot(s, screen);
      if (st.seq !== seq) return;
      Object.assign(st, { loading: false, error: '', data });
    });
    return data;
  } catch (err) {
    if (err.name === 'AbortError') return null;
    scope.paint((s) => { const st = slot(s, screen); if (st.seq === seq) Object.assign(st, { loading: false, error: err.message }); });
    setTimeout(() => { if (scope.live() && state.screen === screen) loadScreen(screen, read, { quiet: true }); }, 3000);
    return null;
  }
}

/** Sets one field's note (tone ok | warn | bad | '') through the scope. */
export function note(scope, screen, field, text, tone = '') {
  scope.paint((s) => { slot(s, screen).notes[field] = text ? { text, tone } : null; });
}

/** Renders a note as the console's inline status text. */
export function noteView(n) {
  if (!n) return nothing;
  return n.tone ? html`<span class=${n.tone}>${n.text}</span>` : n.text;
}
