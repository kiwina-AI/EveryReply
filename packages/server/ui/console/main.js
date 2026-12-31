// Console entry: proves the session, then shows the shell or the sign-in view.
// Boot reads /api/version, then /api/tenants: 401 shows sign-in; any other
// failure reloads after 5000 ms and is never shown as a sign-in form.
import { render } from './lib/lit.js';
import { api, onUnauthenticated } from './lib/net.js';
import { state, update, onChange, currentSite } from './lib/store.js';
import { read as readOverview } from './screens/overview.js';
import { read as readPages } from './screens/pages.js';
import { landingScreen, strippedAddress, carriesParams } from './lib/landing.js';
import { setPeriod, startIdleWatch } from './lib/idle.js';
import { loadScreen } from './lib/screen.js';
import { loadSites } from './lib/sites.js';
import { onSiteChange } from './lib/site.js';
import { refreshLlm } from './lib/llm.js';
import { answerPreviewRenewals } from './lib/preview-renewal.js';
import { t } from './lib/t.js';
import { app } from './shell/app.js';
import { watchDrawer } from './shell/drawer.js';
import { startRouting, onScreen } from './shell/routing.js';
import { signinView, loadSso } from './signin.js';
import { SCREEN_MODULES } from './screens/index.js';

onChange((s) => {
  if (s.boot === 'signin') render(signinView(s), document.body);
  else if (s.boot === 'ready') render(app(s), document.body);
});

function showSignin(carried) {
  update((s) => {
    s.boot = 'signin';
    s.signin.error = carried.idle ? t('signin.notice.idle') : carried.sso ? ssoMessage(carried.sso) : '';
  });
  loadSso();
}

function ssoMessage(code) {
  const key = 'signin.sso.error.' + String(code).replace(/_/g, '-');
  try { return t(key); } catch (err) { return t('signin.sso.error.refused'); }
}

/** Shared readouts every screen shows in the sidebar and the top bar. */
function loadShared() {
  loadScreen('security', (sc) => sc.call('/api/turnstile'), { quiet: true });
  loadScreen('system', (sc) => sc.call('/api/system'), { quiet: true });
  refreshLlm();
  // The Overview's dismissed rows decide the sidebar dots on every screen.
  if (currentSite(state)) {
    loadScreen('site', readOverview, { quiet: true });
    // The Website pages mark is read on every screen, as the other marks are.
    loadScreen('pages', readPages, { quiet: true });
  }
}

async function boot() {
  const url = new URL(location.href);
  const landing = landingScreen(url, { signedIn: true });
  if (carriesParams(url)) history.replaceState(null, '', strippedAddress(url));
  try {
    const v = await api('/api/version', { auth: false });
    update((s) => { s.version = v.version; s.menuSize = v.menu_size || 4; });
    setPeriod(v.idle_timeout_ms, v.idle_warn_ms);
    try { await loadSites(); } catch (err) {
      if (err.status === 401) { showSignin(landing.carried); return; }
      throw err;
    }
    onUnauthenticated(() => { if (state.boot === 'ready') location.reload(); });
    for (const g of ['website', 'admin']) {
      try { if (localStorage.getItem('er.nav.' + g) === '0') state.ui.groups[g] = false; } catch (err) { state.ui.groups[g] = true; }
    }
    update((s) => { s.boot = 'ready'; s.ui.ssoMsg = landing.carried.sso ? ssoMessage(landing.carried.sso) : ''; });
    startIdleWatch();
    answerPreviewRenewals();
    api('/api/session-timeout').then((r) => setPeriod(r.idle_timeout_ms, r.idle_warn_ms)).catch(() => null);
    api('/api/me').then((me) => update((s) => { s.me = me; })).catch(() => null);
    api('/api/appearance-options').then((o) => update((s) => { s.options = o; })).catch(() => null);
    loadShared();
    setInterval(() => { if (document.visibilityState === 'visible') refreshLlm(); }, 60000);
    onScreen((screen, carried) => SCREEN_MODULES[screen].load(state, carried));
    onSiteChange(() => { SCREEN_MODULES[state.screen]?.load(state); loadShared(); });
    watchDrawer();
    startRouting();
  } catch (err) {
    setTimeout(() => location.reload(), 5000);
  }
}

boot();
