// The Chats screen: conversations built from the newest 500 turns, deleting one
// conversation in the site's queue with its files unlinked after the
// rows, and a visitor's file served to the operator only (never public).
import { t } from '../../../core/src/strings.js';
import { isId } from '../../../core/src/ids.js';
import { sniffType } from '../util/sniff.js';
import { siteRoute, siteIdOf } from '../sites/site-route.js';
import { sitesOf } from '../sites/index.js';
import { readUpload, serveAttachment } from '../sites/files.js';
import { groupConversations, coveredBy, CHATS_READ } from '../sites/conversations.js';

export function routes(ctx) {
  const { store } = ctx;
  return [
    {
      method: 'GET', url: '/api/tenants/:id/conversations', access: 'auth',
      handler: async (req) => {
        const id = siteIdOf(req);
        const site = id ? await store.getTenant(id) : null;
        if (!site) return { sessions: [], total_turns: 0 };
        const turns = await store.listConversations(id, { limit: CHATS_READ });
        const covered = coveredBy(await store.listOverrides(id));
        return { sessions: groupConversations(turns, covered), total_turns: await store.countConversations(id) };
      },
    },
    siteRoute(ctx, {
      method: 'DELETE', url: '/api/tenants/:id/conversations/:cid', notFound: 'api.error.generic.unknown-tenant',
      commit: async (site, { req }) => {
        const cid = req.params.cid;
        const r = await store.deleteConversation(site.id, cid);
        if (!r || r.deleted === 0) return { status: 404, body: { error: t('api.error.conversations.not-found') } };
        return { body: { removed: r.deleted }, files: r.files };
      },
    }),
    {
      method: 'GET', url: '/api/tenants/:id/attachments/:cid', access: 'auth',
      handler: async (req, reply) => {
        const id = siteIdOf(req);
        const cid = req.params.cid;
        const turn = id && isId(cid) ? await store.getConversation(id, String(cid).toLowerCase()) : null;
        if (!turn?.attachment) return reply.code(404).send({ error: t('api.error.attachments.none') });
        const bytes = await readUpload(sitesOf(ctx, req.server.log).uploadDir, turn.attachment.id);
        if (!bytes) return reply.code(410).send({ error: t('api.error.attachments.gone') });
        return serveAttachment(reply, bytes, turn.attachment, 'private, no-store', sniffType);
      },
    },
  ];
}
