// Public health and version routes.
import { VERSION } from '../release.js';

export function routes(ctx) {
  return [
    { method: 'GET', url: '/health', access: 'public', handler: async () => ({ ok: true, version: VERSION }) },
    {
      method: 'GET', url: '/api/version', access: 'public',
      handler: async (req, reply) => {
        reply.header('Cache-Control', 'no-store');
        return { name: 'everyreply', version: VERSION, commit: ctx.commit, idle_timeout_ms: ctx.config.IDLE_TIMEOUT_MS,
          idle_warn_ms: ctx.config.IDLE_WARN_MS, auth_required: true, menu_size: ctx.config.MENU_SIZE };
      },
    },
  ];
}
