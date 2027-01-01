// Sign-in, sign-out, identity, password change and the idle period.
import { nowS } from '../util/clock.js';
import { t } from '../../../core/src/strings.js';
import { withoutKeys } from '../../../core/src/text.js';
import { verifyRecord, dummyPasswordRecord, hashPassword } from '../auth/hash.js';
import { checkPassword, MAX_PASSWORD_CHARS } from '../auth/password-rule.js';
import { issueSession, clearSession } from '../auth/issue.js';
import { namesCookie, readCookie, readSession, SESSION_COOKIE } from '../auth/session.js';
import { changeFromAnotherSite } from '../auth/identify.js';
import { clientIp } from '../http/client.js';
import { cutText } from '../../../core/src/cut.js';

const str = (v) => (typeof v === 'string' ? v : '');
const pwField = { type: 'string', maxLength: MAX_PASSWORD_CHARS };

export function routes(ctx) {
  const { store, activity } = ctx;

  async function timeoutBody() {
    const ms = await activity.periodMs();
    return { idle_timeout_ms: ms, idle_warn_ms: ctx.config.IDLE_WARN_MS, minutes: Math.round(ms / 60000) };
  }

  return [
    {
      method: 'POST', url: '/api/login', access: 'public',
      schema: { body: { type: 'object', properties: { email: { type: 'string', maxLength: 1024 }, password: pwField } } },
      handler: async (req, reply) => {
        // A sign-in sent by another site never sets a session in this browser.
        if (changeFromAnotherSite(req)) return reply.code(401).send({ error: t('api.error.login.bad-credentials'), code: 'bad_credentials' });
        const email = str(req.body?.email).trim().toLowerCase();
        const admin = email ? await store.getAdminByEmail(email) : null;
        const record = admin?.password_hash ?? await dummyPasswordRecord();
        const ok = await verifyRecord(str(req.body?.password), record);
        if (!admin?.password_hash || !ok) {
          req.log.warn({ client: clientIp(req), email: withoutKeys(cutText(email, 254)) }, 'sign-in failed');
          return reply.code(401).send({ error: t('api.error.login.bad-credentials'), code: 'bad_credentials' });
        }
        await store.touchAdminLogin(admin.id).catch((err) => req.log.warn({ err: err?.code }, 'last login not recorded'));
        issueSession(ctx, req, reply, admin);
        return { ok: true, email: admin.email };
      },
    },
    {
      method: 'POST', url: '/api/logout', access: 'public',
      handler: async (req, reply) => {
        const token = readCookie(req.headers.cookie, SESSION_COOKIE);
        // A sign-out sent by another site changes nothing, the cookie included. A cookie that
        // cannot be read ends no session, and is cleared all the same.
        if (changeFromAnotherSite(req) || !namesCookie(req.headers.cookie, SESSION_COOKIE)) return { ok: true };
        const s = token === null ? null : readSession(ctx.keys.session, token, nowS(ctx));
        if (s) {
          const admin = await store.getAdmin(s.uid);
          if (admin && admin.session_epoch === s.epoch) {
            await store.bumpSessionEpoch(admin.id);
            activity.forget(admin.id);
          }
        }
        clearSession(ctx, req, reply);
        return { ok: true };
      },
    },
    {
      method: 'GET', url: '/api/me', access: 'public',
      handler: async (req, reply) => {
        reply.header('Cache-Control', 'no-store');
        const c = await ctx.identify(req);
        if (!c) return { signed_in: false };
        if (c.kind === 'user') {
          ctx.previewWarm?.();
          return { signed_in: true, kind: 'user', email: c.email };
        }
        return { signed_in: true, kind: 'key', name: c.name, scope: c.scope };
      },
    },
    {
      method: 'POST', url: '/api/password', access: 'auth',
      adminOnly: { key: 'api.error.password.admin-only' },
      schema: { body: { type: 'object', properties: { current_password: pwField, new_password: pwField } } },
      handler: async (req, reply) => {
        const weak = checkPassword(req.body?.new_password);
        if (weak) return reply.code(400).send(weak);
        const admin = await store.getAdmin(req.erCaller.id);
        if (!admin) return reply.code(401).send({ error: t('api.error.generic.sign-in-required'), code: 'unauthenticated' });
        const first = !admin.password_hash;
        if (!first && !(await verifyRecord(str(req.body?.current_password), admin.password_hash))) {
          req.log.warn({ client: clientIp(req) }, 'password change refused');
          return reply.code(401).send({ error: t('api.error.password.current-wrong'), code: 'bad_credentials' });
        }
        const updated = await store.setAdminPassword(admin.id, await hashPassword(req.body.new_password));
        if (first) req.log.warn({ email: admin.email }, 'first password set');
        issueSession(ctx, req, reply, updated);
        req.erCaller.reissue = false;
        return first ? { ok: true, first: true } : { ok: true };
      },
    },
    {
      method: 'GET', url: '/api/session-timeout', access: 'auth',
      adminOnly: { key: 'api.error.session-timeout.read-admin-only' },
      handler: async () => timeoutBody(),
    },
    {
      method: 'PUT', url: '/api/session-timeout', access: 'auth',
      adminOnly: { key: 'api.error.setting.change-admin-only' },
      handler: async (req, reply) => {
        const minutes = parseMinutes(req.body?.minutes);
        if (minutes === null) return reply.code(400).send({ error: t('api.error.session-timeout.invalid'), field: 'minutes' });
        await store.patchSettings({ idle_timeout_minutes: String(minutes) });
        activity.forgetPeriod();
        req.log.warn({ email: req.erCaller.email, minutes }, 'idle period changed');
        return timeoutBody();
      },
    },
  ];
}

/** 0, or a whole number 1..1440, as a JSON number or a plain decimal string. */
export function parseMinutes(v) {
  let n;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) n = Number(v);
  else return null;
  return Number.isInteger(n) && n >= 0 && n <= 1440 ? n : null;
}
