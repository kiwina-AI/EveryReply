// The widget routes a browser needs inside the Preview, from the widget package's
// own serve functions; the ask ticket is honoured through ctx.previewTickets,
// as the real /widget.js does. Questions are answered by a fixed reply.
import { loadWidgetSource, widgetConfig, widgetScript, frameDocument } from '../../../widget/src/index.js';

export const CHAT_ICON = '<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/>';

/** @param {{asks?:any[], accent?:string}} [o] */
export function widgetModule(o = {}) {
  return {
    routes: (ctx) => [
      {
        method: 'GET', url: '/widget.js', access: 'public',
        handler: async (req, reply) => {
          const q = req.query ?? {};
          const tenant = typeof q.tenant === 'string' ? q.tenant : '';
          const pa = typeof q.pa === 'string' ? q.pa.slice(0, 1000) : '';
          const site = await ctx.store.getTenant(tenant);
          const held = pa && site ? await ctx.previewTickets.verifyAsk(tenant, pa) : null;
          const colour = o.accent ? { accent: o.accent, onaccent: '#ffffff', accenttext: o.accent } : {};
          const cfg = widgetConfig({ tenant, name: site?.name ?? '', icon: CHAT_ICON, ...colour, preview_ask: held ? pa : '' });
          const s = widgetScript(site ? 'ok' : 'unknown', cfg, await loadWidgetSource());
          return reply.headers(s.headers).send(s.body);
        },
      },
      {
        method: 'GET', url: '/widget/frame', access: 'public',
        handler: async (req, reply) => {
          const f = frameDocument(req.query ?? {});
          return reply.headers(f.headers).send(f.body);
        },
      },
      {
        method: 'POST', url: '/api/tenants/:id/ask', access: 'public',
        handler: async (req) => {
          o.asks?.push(req.body);
          return { answer: 'ok', sources: [], sig: 's', suggestions: [] };
        },
      },
    ],
  };
}
