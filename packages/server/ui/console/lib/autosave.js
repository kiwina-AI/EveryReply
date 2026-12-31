// The automatic-save mechanism: a field saves on
// blur, on change for selects, and when the page is hidden, only when its
// value differs from the last saved one. The site scope is captured when the
// person types; saves run one at a time; the field's note is state.
import { forSite } from './site.js';
import { slot } from './screen.js';
import { t } from './t.js';

const pending = new Map();
let queue = Promise.resolve();

// A pending save is held per site as well as per field: an edit for another site never replaces it.
function key(site, screen, field) { return site + '\u0000' + screen + '\u0000' + field; }

/** Records the stored value a field was seeded with (call when its read lands). */
export function seed(s, screen, field, value) {
  const st = slot(s, screen);
  (st.saved ||= {})[field] = value;
  (st.seeded ||= {})[field] = true;
}

/** True once the field's stored value has been seeded; inputs stay disabled until then. */
export function isSeeded(st, field) { return !!st?.seeded?.[field]; }

/** Class for a field just saved (green border for 1200 ms). */
export function savedClass(st, field) { return st?.justsaved?.[field] ? 'justsaved' : ''; }

function flush(k) {
  const job = pending.get(k);
  if (!job) return;
  pending.delete(k);
  const { scope, screen, field, value, save, normalise } = job;
  // A save that fails in any way, a thrown value with no name included, never stops the saves queued after it.
  queue = queue.then(async () => {
    let last;
    scope.paint((s) => { last = slot(s, screen).saved?.[field]; });
    // An edit typed for a site is saved to that site even after another is opened;
    // only the drawing is for the site still open.
    if (scope.live() && normalise(value) === normalise(last ?? '')) return;
    try {
      const stored = await save(scope.lasting(), value);
      scope.paint((s) => {
        const st = slot(s, screen);
        (st.saved ||= {})[field] = stored === undefined ? value : stored;
        // The field shows what was stored (a trimmed title), unless more has been typed since.
        if (st.draft && Object.hasOwn(st.draft, field) && st.draft[field] === value) delete st.draft[field];
        st.notes[field] = null;
        (st.justsaved ||= {})[field] = true;
      });
      setTimeout(() => scope.paint((s) => { slot(s, screen).justsaved[field] = false; }), 1200);
    } catch (err) {
      if (err?.name === 'AbortError') return;
      scope.paint((s) => { slot(s, screen).notes[field] = { text: t('console.common.blur-save.not-saved', { error: err?.message ?? String(err) }), tone: 'bad' }; });
    }
  }).catch(() => undefined);
}

/**
 * Event handlers for one field. `save(scope, value)` performs the request
 * and may return the value the server stored.
 * @param {string} screen @param {string} field
 * @param {(scope: any, value: any) => Promise<any>} save
 * @param {{trim?: boolean}} [o]
 */
export function autosave(screen, field, save, { trim = true } = {}) {
  const field1 = screen + '\u0000' + field;
  const mine = () => [...pending.keys()].filter((k) => pending.get(k).field1 === field1);
  const normalise = (v) => (trim && typeof v === 'string' ? v.trim() : v);
  const value = (e) => (e.target.type === 'checkbox' ? e.target.checked : e.target.value);
  const hold = (e) => { const scope = forSite(); pending.set(key(scope.site, screen, field), { scope, field1, screen, field, value: value(e), save, normalise }); };
  const flushMine = () => { for (const k of mine()) flush(k); };
  return {
    input: hold,
    blur: flushMine,
    change: (e) => { hold(e); flushMine(); },
  };
}

function flushAll() { for (const k of [...pending.keys()]) flush(k); }
addEventListener('pagehide', flushAll);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushAll(); });
