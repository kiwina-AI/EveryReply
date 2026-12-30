// A widget host in a real browser with no network: Playwright answers the fake
// customer page (https://shop.example.com/) and the fake EveryReply origin
// (https://er.example.com) from memory, through the package's own serve functions.
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { loadWidgetSource, widgetConfig, widgetScript, frameDocument } from '../../src/index.js';
import { t } from '../../../core/src/strings.js';

export const API = 'https://er.example.com';
export const SHOP = 'https://shop.example.com/';
export const TENANT = 'bed-tenant-shop';
export const CHAT_ICON = '<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/>';
export { launchChromium } from '../../../core/test/helpers/browser.js';

const SHOP_HTML = readFileSync(new URL('../fixtures/shop.html', import.meta.url), 'utf8');

/** A beige picture with a green ring, standing in for a curated answer's photo. */
export function ringPng(w = 600, h = 400) {
  const png = new PNG({ width: w, height: h });
  const cx = w / 2, cy = h / 2, ro = h * 0.31, ri = h * 0.19;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = Math.hypot(x - cx, y - cy);
    const ring = d <= ro && d >= ri;
    const i = (y * w + x) * 4;
    png.data[i] = ring ? 0x6b : 0xe8; png.data[i + 1] = ring ? 0x8f : 0xdc;
    png.data[i + 2] = ring ? 0x71 : 0xc9; png.data[i + 3] = 255;
  }
  return PNG.sync.write(png);
}

/** Site configuration as the server would send it. */
export function siteConfig(over = {}) {
  return widgetConfig({
    tenant: TENANT, name: 'Example Shop', icon: CHAT_ICON,
    menu: ['What are your opening hours?', 'Do you ship internationally?', 'Can I order a custom set?'],
    ...over,
  });
}

/**
 * Routes every request of a browser context.
 * @param {import('playwright').BrowserContext} context
 * @param {{config?: object, embed?: string, embedInHead?: boolean, shopHeaders?: Record<string,string>, pages?: Record<string,string>, ask?: (q: any, route: any) => any, upload?: (body: string) => any,
 *   pass?: (b: any) => any, log?: any[], extra?: (route: any, url: URL) => Promise<boolean>}} o
 */
export async function routeAll(context, o = {}) {
  const source = await loadWidgetSource();
  const config = o.config ?? siteConfig();
  const embed = o.embed ?? `<script src="${API}/widget.js?tenant=${TENANT}" async></script>`;
  const log = o.log ?? [];
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    log.push({ method: req.method(), url: req.url(), body: req.postData(), headers: req.headers() });
    if (url.origin + '/' === SHOP && url.pathname === '/') {
      const html = o.embedInHead ? SHOP_HTML.replace('</head>', embed + '</head>') : SHOP_HTML.replace('<!--WIDGET-->', embed);
      return route.fulfill({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8', ...(o.shopHeaders ?? {}) }, body: html });
    }
    const page = o.pages?.[url.origin + url.pathname];
    if (page !== undefined) return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: page });
    if (o.extra) { const handled = await o.extra(route, url); if (handled) return undefined; }
    if (url.origin !== API) return route.fulfill({ status: 404, body: '' });
    if (url.pathname === '/widget.js') {
      const r = widgetScript('ok', config, source);
      return route.fulfill({ status: 200, headers: r.headers, body: r.body });
    }
    if (url.pathname === '/widget/frame') {
      const r = frameDocument(Object.fromEntries(url.searchParams));
      return route.fulfill({ status: 200, headers: r.headers, body: r.body });
    }
    if (url.pathname === '/files/ring.png') return route.fulfill({ status: 200, contentType: 'image/png', body: ringPng() });
    const cors = { 'access-control-allow-origin': '*' };
    if (req.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' } });
    }
    if (url.pathname.endsWith('/ask')) {
      const out = o.ask ? await o.ask(JSON.parse(req.postData() || '{}'), route) : { answer: 'ok', sources: [], sig: 's', suggestions: [] };
      if (out === undefined) return undefined;
      const [status, body] = Array.isArray(out) ? out : [200, out];
      return route.fulfill({ status, headers: cors, contentType: 'application/json', body: typeof body === 'string' ? body : JSON.stringify(body) });
    }
    if (url.pathname.endsWith('/upload')) {
      const body = o.upload ? o.upload(req.postDataBuffer()?.toString('latin1') || '') : { ok: true, answer: t('answer.en.attachment-received') };
      return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
    }
    if (url.pathname.endsWith('/pass')) {
      const body = o.pass ? o.pass(JSON.parse(req.postData() || '{}')) : { required: false };
      return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
    }
    return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"Not found"}' });
  });
  return log;
}

/** The chat frame of the page (inside the launcher's shadow root). */
export function chat(page) {
  return page.frameLocator('iframe[allow="clipboard-write"]');
}

/** Opens the chat and waits for the panel. */
export async function openChat(page) {
  await page.locator('button.bubble').click();
  await chat(page).locator('.panel').waitFor();
  await chat(page).locator('.msg.bot').first().waitFor();
}

/** Asks through the composer and waits until Send is enabled again. */
export async function askTyped(page, text, { settle = true } = {}) {
  const f = chat(page);
  await f.locator('input.q').fill(text);
  await f.locator('input.q').press('Enter');
  if (settle) await f.locator('button.send:not([disabled])').waitFor();
}
