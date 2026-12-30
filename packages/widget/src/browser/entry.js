// The served script plays two roles: the launcher on the host page, or (loaded with
// frame=1 inside /widget/frame) the chat panel. It never throws on a page.
import { readSettings, readBottom } from './settings.js';
import { mountLauncher } from './launcher.js';
import { startChat } from './chat.js';
import { whenBody } from './dom.js';
import { t } from './text.js';

/** The script element that loaded this code (currentScript, else by address). */
function ownScript() {
  const cur = document.currentScript;
  if (cur && cur instanceof HTMLScriptElement && cur.src) return cur;
  const all = document.querySelectorAll('script[src*="/widget.js"]');
  return /** @type {HTMLScriptElement|null} */ (all[all.length - 1] || null);
}

export function main() {
  try {
    const script = ownScript();
    const st = readSettings(/** @type {any} */ (window).__EVERYREPLY_CFG__, script ? script.src : '');
    if (!st.tenant || !st.api) {
      console.warn(t('api.error.generic.unknown-tenant'));
      return;
    }
    if (st.frame) {
      whenBody(() => startChat(st));
      return;
    }
    const preview = !!(script && script.hasAttribute('data-preview') && script.getAttribute('data-preview'));
    mountLauncher(st, { bottom: readBottom(script ? script.getAttribute('data-bottom') : ''), preview });
  } catch (err) {
    // The customer's page must keep working whatever happens here.
    console.warn(err);
  }
}
