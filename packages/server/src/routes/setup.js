// The claim action. The claim page itself (GET /setup) is served by the pages module.
import { nowMs } from '../util/clock.js';
import { t } from '../../../core/src/strings.js';
import { withoutKeys } from '../../../core/src/text.js';
import { validateSetupToken } from '../auth/setup-token.js';
import { checkPassword, normaliseEmail, MAX_PASSWORD_CHARS } from '../auth/password-rule.js';
import { hashPassword } from '../auth/hash.js';
import { issueSession } from '../auth/issue.js';
import { changeFromAnotherSite } from '../auth/identify.js';
import { clientIp } from '../http/client.js';

const closed = () => ({ error: t('api.error.setup.closed'), code: 'setup_closed' });

export function routes(ctx) {
  return [{
    method: 'POST', url: '/api/setup', access: 'public',
    schema: { body: { type: 'object', properties: {
      token: { type: 'string', maxLength: 256 }, email: { type: 'string', maxLength: 1024 }, password: { type: 'string', maxLength: MAX_PASSWORD_CHARS },
    } } },
    handler: async (req, reply) => {
      // A setup sent by another site never creates an administrator or a session here.
      if (changeFromAnotherSite(req)) return reply.code(410).send(closed());
      const claim = await validateSetupToken(ctx.store, req.body?.token, nowMs(ctx));
      if (!claim) {
        req.log.warn({ client: clientIp(req) }, 'setup link refused');
        return reply.code(410).send(closed());
      }
      const email = normaliseEmail(req.body?.email);
      if (!email) return reply.code(400).send({ error: t('api.error.setup.bad-email'), code: 'bad_email' });
      const weak = checkPassword(req.body?.password);
      if (weak) return reply.code(400).send(weak);
      const hash = await hashPassword(req.body.password);
      const out = await ctx.store.claimSetup(claim, { email, password_hash: hash });
      if (!out.ok) return reply.code(410).send(closed());
      req.log.info({ email: withoutKeys(email) }, 'administrator created');
      issueSession(ctx, req, reply, out.row);
      return { ok: true, email };
    },
  }];
}
