// API keys: created, listed and revoked by a signed-in administrator only.
import { randomBytes } from 'node:crypto';
import { t } from '../../../core/src/strings.js';
import { withoutKeys } from '../../../core/src/text.js';
import { hashKeySecret } from '../auth/hash.js';
import { cutText } from '../../../core/src/cut.js';

export function routes(ctx) {
  const { store } = ctx;
  return [
    {
      method: 'GET', url: '/api/keys', access: 'auth', adminOnly: { key: 'api.error.keys.manage-admin-only' },
      handler: async () => ({ keys: await store.listApiKeys() }),
    },
    {
      method: 'POST', url: '/api/keys', access: 'auth', adminOnly: { key: 'api.error.keys.create-admin-only' },
      schema: { body: { type: 'object', properties: { name: { type: 'string', maxLength: 4096 }, scope: {} } } },
      handler: async (req, reply) => {
        const name = cutText(typeof req.body?.name === 'string' ? req.body.name.trim() : '', 80);
        if (!name) return reply.code(400).send({ error: t('api.error.keys.name-required') });
        const scope = req.body?.scope === 'read' ? 'read' : 'full';
        for (let attempt = 0; attempt < 3; attempt++) {
          const prefix = randomBytes(6).toString('hex');
          const secret = randomBytes(32).toString('base64url');
          const out = await store.createApiKey({ prefix, name, scope, key_hash: await hashKeySecret(secret) });
          if (out.ok) {
            req.log.info({ prefix: withoutKeys(prefix), name: withoutKeys(name), scope, by: req.erCaller.email }, 'api key created');
            return { ok: true, prefix, name, scope, key: `er_${prefix}_${secret}` };
          }
          if (out.code !== 'exists') break;
        }
        throw new Error('keys: could not store a new key');
      },
    },
    {
      method: 'DELETE', url: '/api/keys/:prefix', access: 'auth', adminOnly: { key: 'api.error.keys.revoke-admin-only' },
      handler: async (req, reply) => {
        const prefix = String(req.params.prefix);
        if (!/^[0-9a-f]{12}$/.test(prefix) || !(await store.revokeApiKey(prefix))) {
          return reply.code(404).send({ error: t('api.error.keys.not-found') });
        }
        req.log.warn({ prefix: withoutKeys(prefix), by: req.erCaller.email }, 'api key revoked');
        return { ok: true };
      },
    },
  ];
}
