// One Turnstile challenge run in this page (off screen) for the Chat security
// checks.

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading = null;

function script() {
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = SCRIPT;
      el.async = true;
      el.onload = () => resolve(window['turnstile']);
      el.onerror = () => { loading = null; reject(new Error('unavailable')); };
      document.head.append(el);
    });
  }
  return loading;
}

/**
 * Runs one invisible challenge with the site key; resolves to the body for
 * POST /api/turnstile/test: {token} or {error_code}. Gives up after 20000 ms.
 */
export async function challenge(siteKey) {
  let ts;
  try { ts = await script(); } catch (err) { return { error_code: 'unavailable' }; }
  const box = document.getElementById('ts-testbox');
  if (!ts || !box) return { error_code: 'unavailable' };
  return new Promise((resolve) => {
    let id = null, finished = false;
    const drop = () => { try { if (id !== null) ts.remove(id); } catch (err) { id = null; } };
    // A widget that answers while it is still being rendered has no id yet: it is removed once it has one.
    const done = (body) => { if (finished) return; finished = true; clearTimeout(timer); drop(); resolve(body); };
    const timer = setTimeout(() => done({ error_code: 'timeout' }), 20000);
    try {
      id = ts.render(box, { sitekey: siteKey, callback: (token) => done({ token }), 'error-callback': (code) => { done({ error_code: String(code || '') }); return true; } });
      if (finished) drop();
    } catch (err) {
      // the challenge could not start; reported like a script that never loaded
      done({ error_code: 'unavailable' });
    }
  });
}
