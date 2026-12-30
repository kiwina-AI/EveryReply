// What the server sends for /widget.js and /widget/frame. Pure functions, usable by
// Node and the Worker; headers come from core headersFor().
import { escAttr, escHtml, escJsonForScript } from '../../core/src/escape.js';
import { headersFor } from '../../core/src/headers.js';
import { t } from '../../core/src/strings.js';

export const TENANT_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** The configuration fields, in contract order, with their empty values. */
export const CONFIG_FIELDS = Object.freeze({
  tenant: '', api: '', name: '', title: '', greeting: '', closed: false, closed_message: '',
  accent: '', onaccent: '', accenttext: '', position: '', icon: '', bubble_image: '', menu: [],
  turnstile_sitekey: '', preview_ask: '',
});

/**
 * The configuration object with every contract field present and typed; `try_key`
 * and `notice` only for a demonstration. Values are passed through unchanged.
 * @param {Record<string, unknown>} fields
 */
export function widgetConfig(fields) {
  const out = {};
  for (const [k, empty] of Object.entries(CONFIG_FIELDS)) {
    const v = fields[k];
    if (typeof empty === 'boolean') out[k] = v === true;
    else if (Array.isArray(empty)) out[k] = Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
    else out[k] = typeof v === 'string' ? v : '';
  }
  out.api = '';
  if (typeof fields.try_key === 'string' && fields.try_key) {
    out.try_key = fields.try_key;
    out.notice = typeof fields.notice === 'string' ? fields.notice : '';
    out.turnstile_sitekey = '';
  }
  return out;
}

/** `window.__EVERYREPLY_CFG__=<JSON>;` with the script-context JSON escaper. */
export function configLine(config) {
  return `window.__EVERYREPLY_CFG__=${escJsonForScript(config)};\n`;
}

/**
 * Body of GET /widget.js for one outcome.
 * @param {'unknown'|'bad-key'|'off'|'ok'} outcome
 *   unknown: unknown, malformed or missing id, or an expired demonstration;
 *   bad-key: a demonstration key that does not verify; off: the site is switched off.
 * @param {object} [config] widgetConfig() result, for 'ok'
 * @param {string} [source] the widget source from loadWidgetSource(), for 'ok'
 * @returns {{headers: Record<string,string>, body: string}}
 */
export function widgetScript(outcome, config, source) {
  const headers = headersFor('widget-script');
  if (outcome === 'bad-key') return { headers, body: t('widget.script.unknown-demonstration') + '\n' };
  if (outcome === 'off') return { headers, body: t('widget.script.turned-off') + '\n' };
  if (outcome !== 'ok' || !config || typeof source !== 'string' || !source) return { headers, body: '\n' };
  return { headers, body: configLine(config) + source };
}

/**
 * The frame's query as the contract keeps it: key cut to 200, pa to 1000,
 * preview reduced to a flag.
 * @param {Record<string, unknown>} q
 */
export function frameQuery(q) {
  const s = (v) => (typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '');
  return {
    tenant: s(q.tenant),
    key: s(q.key).slice(0, 200),
    preview: s(q.preview) === '1',
    pa: s(q.pa).slice(0, 1000),
  };
}

/**
 * Body and headers of GET /widget/frame. The script address is relative to the
 * frame's own origin.
 * @param {Record<string, unknown>} query the raw query
 * @returns {{headers: Record<string,string>, body: string}}
 */
export function frameDocument(query) {
  const headers = headersFor('widget-frame');
  const q = frameQuery(query);
  const title = escHtml(t('widget.frame.document-title'));
  if (!TENANT_RE.test(q.tenant)) return { headers, body: `<!doctype html><title>${title}</title>` };
  const p = new URLSearchParams({ frame: '1', tenant: q.tenant });
  if (q.key) p.set('key', q.key);
  if (q.preview) p.set('preview', '1');
  if (q.pa) p.set('pa', q.pa);
  const body = '<!doctype html><html><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
    + `<title>${title}</title>`
    + '<style>html,body{height:100%;margin:0;background:transparent}</style>'
    + `</head><body><script src="${escAttr('/widget.js?' + p.toString())}"></script></body></html>`;
  return { headers, body };
}
