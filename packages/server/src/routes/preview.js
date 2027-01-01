// The Preview routes: the shell, its two ticket endpoints, the
// previewed page and its render state. The shell needs an administrator session;
// the previewed page and the render state accept the session or a shell ticket
// for the same site. A caller with neither never sees a preview.
import { t } from '../../../core/src/strings.js';
import { headersFor } from '../../../core/src/headers.js';
import { cutText } from '../../../core/src/cut.js';
import { requestHost, requestProtocol } from '../http/client.js';
import { SITE_ID } from '../preview/tickets.js';
import { previewShell } from '../pages/preview-shell.js';

const FRAME_DESTS = new Set(['iframe', 'frame', 'embed', 'object']);
const badId = () => ({ error: t('api.error.generic.bad-tenant-id') });
const signIn = () => ({ error: t('api.error.generic.sign-in-required'), code: 'unauthenticated' });
const firstOf = (v) => (typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '');

/** A document request with no credential: 401 empty to a frame, else to sign-in. */
function refuseDocument(req, reply) {
  const dest = String(req.headers['sec-fetch-dest'] ?? '').toLowerCase();
  if (FRAME_DESTS.has(dest)) return reply.code(401).header('Content-Type', 'text/plain; charset=utf-8').header('Cache-Control', 'no-store').send('');
  return reply.code(302).header('Location', '/').header('Cache-Control', 'no-store').send('');
}

/** The origin the widget is served from: the Server Address, else this request's own. */
function widgetOriginOf(ctx, req) {
  const configured = ctx.publicOrigin();
  if (configured) return configured;
  try {
    const u = new URL(`${requestProtocol(req)}://${requestHost(req)}`);
    return u.host ? u.origin : null;
  } catch (err) {
    if (err instanceof TypeError) return null;
    throw err;
  }
}

export function routes(ctx) {
  // The server's one ticket factory and Preview service (wireServer), read per
  // request: the warm-up and these routes see the same renders.
  const tickets = {
    /** @param {string} id @param {string} ticket */ verifyFrame: (id, ticket) => ctx.previewTickets.verifyFrame(id, ticket),
    /** @param {string} id @param {string} ticket */ verifyAsk: (id, ticket) => ctx.previewTickets.verifyAsk(id, ticket),
    /** @param {string} id @param {{id:string, epoch:number}} a */ mintFrame: (id, a) => ctx.previewTickets.mintFrame(id, a),
    /** @param {string} id @param {{id:string, epoch:number}} a */ mintAsk: (id, a) => ctx.previewTickets.mintAsk(id, a),
  };
  const preview = {
    /** @param {string} id @param {string} url */ sitePage: (id, url) => ctx.preview.sitePage(id, url),
    /** @param {string} id */ renderState: (id) => ctx.preview.renderState(id),
  };

  /** The signed-in administrator of this request, or null (an API key is not one). */
  async function admin(req) {
    const c = await ctx.identify(req);
    return c && c.kind === 'user' ? { id: c.id, epoch: c.session.epoch } : null;
  }

  /** Session first, then a shell ticket for this site. */
  async function sessionOrTicket(req, id) {
    const a = await admin(req);
    if (a) return a;
    const held = await tickets.verifyFrame(id, cutText(firstOf(req.query?.t), 1000));
    return held ? { id: held.uid, epoch: held.epoch } : null;
  }

  return [
    {
      method: 'GET', url: '/demo/:id', access: 'public',
      handler: async (req, reply) => {
        const id = req.params.id;
        if (!SITE_ID.test(id)) return reply.code(400).send(badId());
        const a = await admin(req);
        if (!a) return refuseDocument(req, reply);
        if (!(await ctx.store.getTenant(id))) return reply.code(404).send({ error: t('api.error.generic.no-such-site') });
        const page = await previewShell({ siteId: id, ticket: tickets.mintFrame(id, a) });
        return reply.code(200).headers(page.headers).send(page.body);
      },
    },
    {
      method: 'GET', url: '/demo/:id/ticket', access: 'auth',
      handler: async (req, reply) => {
        const id = req.params.id;
        if (!SITE_ID.test(id)) return reply.code(400).send(badId());
        const a = await admin(req);
        if (!a) return reply.code(401).send(signIn());
        return reply.header('Cache-Control', 'no-store').send({ t: tickets.mintFrame(id, a) });
      },
    },
    {
      method: 'GET', url: '/demo/:id/ask-ticket', access: 'auth',
      handler: async (req, reply) => {
        const id = req.params.id;
        if (!SITE_ID.test(id)) return reply.code(400).send(badId());
        const a = await admin(req);
        if (!a) return reply.code(401).send(signIn());
        const held = cutText(firstOf(req.query?.pa), 1000);
        if (held) {
          const h = await tickets.verifyAsk(id, held);
          if (!h || h.uid !== a.id || h.epoch !== a.epoch) return reply.code(401).send(signIn());
        }
        return reply.header('Cache-Control', 'no-store').send({ pa: await tickets.mintAsk(id, a) });
      },
    },
    {
      method: 'GET', url: '/demo/:id/site', access: 'public',
      handler: async (req, reply) => {
        const id = req.params.id;
        if (!SITE_ID.test(id)) return reply.code(400).send(badId());
        const a = await sessionOrTicket(req, id);
        if (!a) return refuseDocument(req, reply);
        const origin = widgetOriginOf(ctx, req);
        if (!origin) return reply.code(400).header('Content-Type', 'text/plain; charset=utf-8').send('');
        // No ask ticket in the page: the page's own styles can read an attribute. The
        // widget's frame asks the top window for one, as it does to renew it.
        const widgetUrl = `${origin}/widget.js?tenant=${encodeURIComponent(id)}`;
        const html = await preview.sitePage(id, widgetUrl);
        return reply.code(200).headers(headersFor('preview-site', { widgetOrigin: origin })).send(html);
      },
    },
    {
      method: 'GET', url: '/demo/:id/render-state', access: 'public',
      handler: async (req, reply) => {
        const id = req.params.id;
        if (!SITE_ID.test(id)) return reply.code(400).send(badId());
        if (!(await sessionOrTicket(req, id))) return reply.code(401).header('Cache-Control', 'no-store').send(signIn());
        return reply.header('Cache-Control', 'no-store').send({ state: preview.renderState(id) });
      },
    },
  ];
}
