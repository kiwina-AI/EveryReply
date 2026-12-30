// GET /setup: the claim page for a valid setup token, otherwise the "setup
// closed" page with 410, the two told apart only by validity. The token check
// is the one in auth/setup-token.js (shape first, two at once, equal work).
import { nowMs } from '../util/clock.js';
import { validateSetupToken } from '../auth/setup-token.js';
import { publicSummary } from '../sso/providers.js';
import { requestProtocol } from '../http/client.js';
import { claimPage, closedPage } from '../pages/setup-page.js';

export function routes(ctx) {
  return [{
    method: 'GET', url: '/setup', access: 'public',
    handler: async (req, reply) => {
      const q = req.query ?? {};
      const token = typeof q.token === 'string' ? q.token : '';
      const https = requestProtocol(req) === 'https';
      const valid = await validateSetupToken(ctx.store, token, nowMs(ctx));
      const page = valid
        ? claimPage({ https, providers: publicSummary(ctx.config, ctx.publicOrigin()).providers })
        : closedPage({ https });
      return reply.code(page.status).headers(page.headers).send(page.body);
    },
  }];
}
