// POST /api/tenants/:id/ask: the gates in this order (site, switch,
// opening hours with capture, question, demonstration admission, history,
// preview, visitor cap and check through admitVisitor), then the answer. Every
// reservation admission made is spent or released on every exit.
import { t } from '../../../core/src/strings.js';
import { networkOf } from '../../../core/src/ip.js';
import { admitVisitor } from '../../../core/src/admission.js';
import { acceptHistory } from '../../../core/src/answer-history.js';
import { clientIp } from '../http/client.js';
import { servicesOf } from '../services/index.js';
import { bodyObject } from '../services/request-shape.js';
import { answersOf } from '../answers/service.js';
import { answerAdmitted } from '../answers/ask-flow.js';
import { outboundOrigin } from '../http/outbound-origin.js';
import { previewOf, sessionIdOf, siteForVisitor } from '../answers/visitor.js';
import { admissionFault } from '../../../core/src/try/ask.js';
import { EMPTY_QUESTION_KEY } from '../../../core/src/try/host-choices.js';
import { cutText } from '../../../core/src/cut.js';
import { QUESTION_MAX, askedQuestion } from '../../../core/src/question-max.js';

export { QUESTION_MAX };

export function routes(ctx) {
  const store = ctx.store;
  return [{
    method: 'POST', url: '/api/tenants/:id/ask', access: 'public',
    handler: async (req, reply) => {
      // A visitor's answer carries what the visitor sent (a pass, a signed turn): no cache keeps one.
      reply.header('Cache-Control', 'no-store');
      const sv = servicesOf(ctx);
      const started = sv.now();
      const site = await siteForVisitor(ctx, String(req.params.id), started);
      if (!site) return reply.code(404).send({ error: t('api.error.generic.unknown-tenant') });
      if (site.enabled === false) return reply.code(503).send({ error: t('api.error.ask.switched-off'), disabled: true });
      const b = bodyObject(req);
      const demo = Boolean(site.expires_at);
      const caller = await ctx.identify(req);
      const staff = Boolean(caller && caller.scope === 'full');
      const staffPreview = staff && b.preview === true;
      const preview = await previewOf(ctx, site.id, staffPreview, b.preview_ask);
      // A question from the bubble on the Preview screen (an ask ticket) is recorded in Chats;
      // a staff caller's own preview flag is not. Neither counts against any allowance.
      const record = !preview || !staffPreview;
      const question = typeof b.question === 'string' ? askedQuestion(b.question) : '';
      const channel = b.channel === 'voice' ? 'voice' : 'widget';
      const sessionId = sessionIdOf(b.session_id);
      const admission = await admitVisitor({
        kind: 'question', siteId: site.id, hours: site.hours, demo, preview, blank: !question,
        network: networkOf(clientIp(req)), pass: typeof b.pass === 'string' ? cutText(b.pass, 4096) : null,
      }, { store: ctx.spendStore ?? sv.spendStore, breaker: sv.breaker, now: sv.now, log: ctx.log ?? null });
      try {
        if (admission.closed) {
          // A question recorded when open is kept when closed; a staff preview shows what a visitor would see,
          // and any other question not kept is not told it was saved.
          const kept = admission.closed.capture && question && admission.modelAllowed && record;
          // A question the store could not keep is not told it was kept; the visitor still hears the site is closed.
          let saved = false;
          if (kept) {
            await answersOf(ctx).afterAnswer('closed.not-recorded', async () => {
              await answersOf(ctx).writeTurn(site.id, {
                channel, question, answer: '', sources: [], trace: { closed: true, found: false, provider: null },
                override_hit: false, session_id: sessionId, closed: true,
              });
              saved = true;
              await admission.spend();
            });
          }
          const message = saved || staffPreview ? admission.closed.message : admission.closed.notKept;
          return reply.code(503).send({ error: message, code: 'closed', closed: true });
        }
        if (!question) return reply.code(400).send({ error: t(demo ? EMPTY_QUESTION_KEY.node : 'api.error.ask.question-required') });
        if (demo) {
          let refusal;
          try {
            refusal = await ctx.tryFeature.admitAsk({ req, site, question, body: b });
          } catch (err) {
            ctx.log?.warn({ event: 'try.admission-failed', site: site.id, code: err?.code ?? null }, 'demonstration admission failed');
            return admissionFault();
          }
          if (refusal) return reply.code(refusal.status ?? 200).send(refusal.body);
        }
        const history = await acceptHistory(b.history, site.id, ctx.keys.turn);
        const out = await answerAdmitted(ctx, { site, question, history, admission, staff, preview, record, demo, channel, sessionId, started, origin: outboundOrigin(ctx, req) });
        return reply.code(out.status).send(out.body);
      } finally {
        await admission.release();
      }
    },
  }];
}
