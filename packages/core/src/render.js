// The Cloudflare Browser Rendering client: one attempt, a 35 s navigation and a
// 40 s abort, the shadow-root freezing script, and an 8 MiB cap on the reply
//. Destination checks belong to createProviderFetch.
import { readJsonCapped } from './read-capped.js';
import { ReadError, READ_CODES } from './read-error.js';
import { PROVIDER_ENDPOINTS } from './provider-endpoints.js';

export const RENDER_CAP = 8 * 1024 * 1024;
export const RENDER_NAV_TIMEOUT_MS = 35000;
export const RENDER_ABORT_MS = 40000;
export const RENDER_SETTLE_MS = 6000;
export const ACCOUNT = /^[A-Za-z0-9]{1,64}$/;

/**
 * The renderer credentials in force, or null when no renderer is configured.
 * @param {Record<string, any>} config
 * @returns {{account:string, token:string}|null}
 */
export function renderCredentials(config) {
  // The first value that is not blank: a blanked browser setting falls back to the shared one.
  const pick = (...v) => v.map((x) => String(x ?? '').trim()).find(Boolean) ?? '';
  const account = pick(config.CF_BROWSER_ACCOUNT_ID, config.CF_ACCOUNT_ID);
  const fallback = config.LLM_FALLBACK_PROVIDER === 'cloudflare' ? config.LLM_FALLBACK_API_KEY : '';
  const token = pick(config.CF_BROWSER_TOKEN, config.CF_API_TOKEN, fallback);
  if (!ACCOUNT.test(account) || !token) return null;
  return { account, token };
}

// Runs in the rendering browser: settles, waits for a stable count of shadow
// roots, writes each open root as a declarative template (depth first) with its
// adopted sheets, then marks the document so the service returns it.
export const FREEZE_SCRIPT = `(function(){
var d=document,SETTLE=${RENDER_SETTLE_MS};
function roots(){var n=0,a=d.querySelectorAll('*');for(var i=0;i<a.length;i++)if(a[i].shadowRoot)n++;return n;}
function css(list){var o='';for(var i=0;i<list.length;i++){var r=null;try{r=list[i].cssRules;}catch(e){r=null;}if(r)for(var j=0;j<r.length;j++)o+=r[j].cssText+'\\n';}return o;}
function freeze(root){var a=root.querySelectorAll('*');for(var i=0;i<a.length;i++){var el=a[i],sr=el.shadowRoot;if(!sr)continue;freeze(sr);
var t=d.createElement('template');t.setAttribute('shadowrootmode','open');var s=css(sr.adoptedStyleSheets||[]);
t.innerHTML=(s?'<style>'+s+'</style>':'')+sr.innerHTML;el.insertBefore(t,el.firstChild);}}
function images(){var a=d.images,p=[];for(var i=0;i<a.length;i++)if(!a[i].complete)p.push(new Promise(function(r){a[i].addEventListener('load',r);a[i].addEventListener('error',r);}));return Promise.all(p);}
function done(){freeze(d);var s=css(d.adoptedStyleSheets||[]);if(s){var st=d.createElement('style');st.textContent=s;(d.head||d.documentElement).appendChild(st);}
d.documentElement.setAttribute('data-er-frozen','1');}
function stable(last,same,waited){setTimeout(function(){var n=roots(),s=n===last?same+1:0;if(s>=2||waited+300>=5000)return done();stable(n,s,waited+300);},300);}
function start(){stable(roots(),0,0);}
setTimeout(function(){Promise.all([images(),d.fonts?d.fonts.ready:null]).then(start,start);},SETTLE);
})();`;

/**
 * The request body for one render. The hour marker keeps the service's own
 * cache from holding a bad capture for longer than an hour.
 * @param {string} url @param {number} nowMs
 */
export function renderBody(url, nowMs) {
  const marker = `/* er-hour ${Math.floor(nowMs / 3600000)} */\n`;
  return {
    url,
    gotoOptions: { waitUntil: 'networkidle2', timeout: RENDER_NAV_TIMEOUT_MS },
    addScriptTag: [{ content: marker + FREEZE_SCRIPT }],
    waitForSelector: { selector: 'html[data-er-frozen]', timeout: RENDER_SETTLE_MS + 6000 },
  };
}

/**
 * @param {{config:Record<string, any>, providerFetch:(purpose:'render', url:string, init?:RequestInit) => Promise<Response>,
 *   now?:() => number, isPrivate?:(url:string) => boolean|Promise<boolean>}} deps
 */
export function createRenderer({ config, providerFetch, now = Date.now, isPrivate = undefined }) {
  const creds = renderCredentials(config);
  const endpoint = creds ? `${PROVIDER_ENDPOINTS.cloudflare}/accounts/${creds.account}/browser-rendering/content` : '';

  /**
   * Render one address. Resolves to the HTML; any failure throws.
   * @param {string} url
   * @returns {Promise<string>}
   */
  async function render(url) {
    if (!creds) throw new ReadError(READ_CODES.BAD_URL, { detail: 'no renderer configured' });
    // A website at a private address is never sent to the remote renderer.
    if (await isPrivate?.(url)) throw new ReadError(READ_CODES.BAD_URL, { detail: 'private address' });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(new ReadError(READ_CODES.TIMEOUT)), RENDER_ABORT_MS);
    try {
      const res = await providerFetch('render', endpoint, {
        method: 'POST',
        headers: { authorization: `Bearer ${creds.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(renderBody(url, now())),
        signal: ctl.signal,
      });
      if (res.status < 200 || res.status > 299) {
        res.body?.cancel?.().catch(() => { /* the body is already closed */ });
        throw new ReadError(READ_CODES.HTTP_STATUS, { status: res.status, detail: 'renderer refused' });
      }
      const out = await readJsonCapped(res.body, RENDER_CAP);
      const html = out && typeof out === 'object' ? (typeof out.result === 'string' ? out.result : null) : null;
      if (!html || out.success === false) throw new ReadError(READ_CODES.EMPTY_BODY, { detail: 'renderer returned no page' });
      return html;
    } catch (err) {
      if (ctl.signal.aborted) throw new ReadError(READ_CODES.TIMEOUT, { cause: err });
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  return { configured: creds !== null, render };
}
