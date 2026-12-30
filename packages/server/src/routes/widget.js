// The widget on the Node host: GET /widget.js (always 200, a single newline for
// an unknown site) and GET /widget/frame (framable by every page,
// no referrer). The widget package builds both bodies.
import { widgetScript, frameDocument, loadWidgetSource } from '../../../widget/src/index.js';
import { widgetFor } from '../sites/widget-config.js';
import { sitesOf } from '../sites/index.js';

/** @param {any} reply @param {{headers:Record<string,string>, body:string}} out */
function sendDoc(reply, out) {
  for (const [k, v] of Object.entries(out.headers)) reply.header(k, v);
  return reply.code(200).send(out.body);
}

export function routes(ctx) {
  return [
    {
      method: 'GET', url: '/widget.js', access: 'public',
      handler: async (req, reply) => {
        const r = await widgetFor(ctx, req.query ?? {}, sitesOf(ctx, req.server.log).now());
        if (r.outcome !== 'ok') return sendDoc(reply, widgetScript(r.outcome));
        let source;
        try {
          source = await loadWidgetSource();
        } catch (err) {
          // the release's widget source could not be read; the next request retries
          req.log.error({ err: { message: err?.message } }, 'widget source not read');
          return sendDoc(reply, widgetScript('unknown'));
        }
        return sendDoc(reply, widgetScript('ok', r.config, source));
      },
    },
    {
      method: 'GET', url: '/widget/frame', access: 'public',
      handler: async (req, reply) => sendDoc(reply, frameDocument(req.query ?? {})),
    },
  ];
}
